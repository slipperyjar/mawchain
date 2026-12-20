#!/usr/bin/env bash
# Static checks of the monitoring config (P04, CI job "infra"):
#   promtool check rules + unit tests of every alert, the rendered alertmanager.yml through
#   amtool check-config, and the Telegram template rendered with sample data.
# Uses promtool/amtool from PATH (or PROMTOOL/AMTOOL), otherwise the pinned docker images.
#   infra/monitoring/check.sh
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROLE_DEFAULTS=$HERE/../ansible/roles/monitoring/defaults/main.yml
image_of() { sed -n "s/^monitoring_$1_image: *//p" "$ROLE_DEFAULTS"; }

tool() { # tool <promtool|amtool> <image key> <args…>: run with the work dir mounted at /w
  local name=$1 key=$2 var
  shift 2
  var=$(printf '%s' "$name" | tr '[:lower:]' '[:upper:]')
  if [ -n "${!var:-}" ]; then
    (cd "$WORK" && "${!var}" "$@")
  elif command -v "$name" >/dev/null; then
    (cd "$WORK" && "$name" "$@")
  else
    docker run --rm -u "$(id -u):$(id -g)" -v "$WORK:/w" -w /w --entrypoint "$name" "$(image_of "$key")" "$@"
  fi
}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp -r "$HERE/prometheus" "$WORK/prometheus"
mkdir -p "$WORK/alertmanager/templates"
cp "$HERE/alertmanager/telegram.tmpl" "$WORK/alertmanager/templates/"
printf '123456:check-token\n' >"$WORK/alertmanager/telegram_bot_token"

echo "== promtool check rules"
tool promtool prometheus check rules prometheus/rules/degen.rules.yml
echo "== promtool test rules"
tool promtool prometheus test rules prometheus/tests/degen.rules.test.yml

echo "== alertmanager.yml (rendered from the monitoring role) → amtool check-config"
python3 - "$HERE/../ansible/roles/monitoring/templates/alertmanager.yml.j2" "$WORK/alertmanager/alertmanager.yml" <<'PY'
import sys
import jinja2

src, dest = sys.argv[1], sys.argv[2]
out = jinja2.Environment(undefined=jinja2.StrictUndefined).from_string(open(src).read()).render(
    ansible_managed="rendered by infra/monitoring/check.sh",
    monitoring_telegram_enabled=True,
    monitoring_group_wait="30s",
    monitoring_group_interval="2m",
    monitoring_repeat_interval="3h",
    monitoring_telegram_chat_id=-1001234567890,
    monitoring_telegram_api_url="https://api.telegram.org",
)
out = out.replace("/etc/alertmanager/", "/w/alertmanager/")
open(dest, "w").write(out)
PY
if [ -n "${AMTOOL:-}" ] || command -v amtool >/dev/null; then
  sed -i "s|/w/alertmanager/|$WORK/alertmanager/|g" "$WORK/alertmanager/alertmanager.yml"
fi
tool amtool alertmanager check-config alertmanager/alertmanager.yml

echo "== Telegram template renders"
tool amtool alertmanager template render --template.glob='alertmanager/templates/*.tmpl' \
  --template.text='{{ template "degen.telegram" . }}' >/dev/null
echo "monitoring config OK"
