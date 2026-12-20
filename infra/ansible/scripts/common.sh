#!/usr/bin/env bash
# Shared helpers of deploy.sh, genesis.sh, upgrade.sh, add-node.sh (sourced, P04).
set -euo pipefail

ANSIBLE_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ANSIBLE_DIR"

die() { echo "error: $*" >&2; exit 1; }

envs() { for d in inventory/*/; do d=${d%/}; printf '%s ' "${d#inventory/}"; done; }

# require_env <env>: the inventory folder exists.
require_env() {
  [ -n "${1:-}" ] || die "missing <env> (one of: $(envs))"
  [ -d "inventory/$1" ] || die "no inventory/$1 (one of: $(envs))"
  command -v ansible-playbook >/dev/null || die "ansible-playbook not found: pip install -r infra/ansible/requirements.txt"
}

# vault_args <env>: how ansible gets the vault password (file, env var or prompt).
vault_args() {
  local vault="inventory/$1/group_vars/all/vault.yml"
  if [ -n "${ANSIBLE_VAULT_PASSWORD_FILE:-}" ]; then
    return 0
  elif [ -f .vault-pass ]; then
    printf '%s\n' --vault-password-file "$ANSIBLE_DIR/.vault-pass"
  elif [ -f "$vault" ] && head -n1 "$vault" | grep -q "^[$]ANSIBLE_VAULT"; then
    printf '%s\n' --ask-vault-pass
  fi
}

# with_localhost <limit>: the controller plays (checks, genesis plan, upgrade bookkeeping) run on
# localhost, so a --limit always keeps it.
with_localhost() {
  case ",$1," in *,localhost,*) printf '%s' "$1" ;; *) printf '%s' "$1,localhost" ;; esac
}

# playbook <env> <file> [args…]
playbook() {
  local env=$1 file=$2
  shift 2
  local -a vargs=() args=()
  while IFS= read -r a; do [ -n "$a" ] && vargs+=("$a"); done < <(vault_args "$env")
  while [ $# -gt 0 ]; do
    case $1 in
      -l | --limit) args+=("$1" "$(with_localhost "${2:?--limit needs hosts}")"); shift 2 ;;
      --limit=*) args+=("--limit=$(with_localhost "${1#--limit=}")"); shift ;;
      *) args+=("$1"); shift ;;
    esac
  done
  ansible-playbook -i "inventory/$env" "${vargs[@]}" "$file" "${args[@]}"
}

# env_var <env> <name>: a variable as Ansible sees it on localhost.
env_var() {
  local -a vargs=()
  while IFS= read -r a; do [ -n "$a" ] && vargs+=("$a"); done < <(vault_args "$1")
  ansible localhost -i "inventory/$1" "${vargs[@]}" -m ansible.builtin.debug -a "var=$2" 2>/dev/null \
    | sed -n "s/^ *\"$2\": \"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -n1
}
