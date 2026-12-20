"""Checks of infra/public: peers.json schema, the compose file and install.sh argument handling."""

from __future__ import annotations

import json
import os
import re
import subprocess

import pytest
import yaml

from conftest import PUBLIC_DIR, REPO_ROOT

INSTALL_SH = PUBLIC_DIR / "install.sh"


def _heredoc_compose() -> str:
    text = INSTALL_SH.read_text()
    m = re.search(r"^write_compose\(\) \{\n  cat >\"\$1\" <<'EOF'\n(.*?)^EOF$", text, re.S | re.M)
    assert m, "write_compose heredoc not found in install.sh"
    return m.group(1)


def test_compose_file_equals_install_heredoc():
    assert (PUBLIC_DIR / "docker-compose.validator.yml").read_text() == _heredoc_compose()


def test_compose_exposes_only_p2p_publicly():
    compose = yaml.safe_load((PUBLIC_DIR / "docker-compose.validator.yml").read_text())
    ports = compose["services"]["degend"]["ports"]
    public = [p for p in ports if not str(p).startswith("127.0.0.1:")]
    assert public == ["26656:26656"]


def test_hub_snapshots_follow_schema(peers_schema):
    for path in [REPO_ROOT / "apps/hub/public/peers.json", REPO_ROOT / "apps/hub/public/devnet/peers.json"]:
        if path.exists():
            peers_schema.validate(json.loads(path.read_text()))


def test_network_env_matches_chain_json():
    chain = json.loads((REPO_ROOT / "packages/config/chain.json").read_text())
    env = (PUBLIC_DIR / "network.env").read_text()
    for net in ("devnet", "testnet"):
        chain_id = chain["chains"][net]["chainId"]
        assert f"DEGEN_{net.upper()}_CHAIN_ID='{chain_id}'" in env


def _run_install(*args: str, env: dict | None = None) -> subprocess.CompletedProcess:
    e = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/tmp")}
    e.update(env or {})
    return subprocess.run(["bash", str(INSTALL_SH), *args], capture_output=True, text=True, env=e, timeout=30)


def test_install_help():
    r = _run_install("--help")
    assert r.returncode == 0
    assert "--moniker" in r.stdout and "--state-sync" in r.stdout


@pytest.mark.parametrize(
    "args, message",
    [
        ((), "--moniker is required"),
        (("--moniker", "bad\x1bname"), "--moniker"),
        (("--moniker", "x" * 65), "--moniker"),
        (("--moniker", "ok", "--network", "mainnet"), "devnet or testnet"),
        (("--moniker", "ok", "--wait", "soon"), "--wait"),
        (("--moniker", "ok", "--bogus"), "unknown option"),
    ],
)
def test_install_rejects_bad_arguments(args, message):
    r = _run_install(*args)
    assert r.returncode != 0
    assert message in r.stderr


def test_install_requires_root_after_valid_arguments():
    if os.geteuid() == 0:
        pytest.skip("runs as root here; the root check cannot fail")
    r = _run_install("--moniker", "my node")
    assert r.returncode != 0
    assert "run as root" in r.stderr


# Network with one upgrade (v0.2.0 at 361) and snapshots every 100 blocks: the e2e case where a node
# joined right after the upgrade, restored the snapshot of height 300 and must start on v0.1.0.
_BINARIES = [
    {"name": "genesis", "version": "v0.1.0", "height": 1, "assets": {"linux/amd64": {"url": "u1", "sha256": "a" * 64}}},
    {"name": "v0.2.0", "version": "v0.2.0", "height": 361, "assets": {"linux/amd64": {"url": "u2", "sha256": "b" * 64}}},
]
_SNAPSHOT_CASES = [
    # (state sync, network height, start version, staged upgrades)
    (False, 5000, "v0.1.0", "v0.2.0"),
    (True, 380, "v0.1.0", "v0.2.0"),
    (True, 420, "v0.2.0", ""),
    (True, 50, "v0.1.0", "v0.2.0"),
]

_CHOOSE = r"""
source <(sed '$d' "$1")
curl() {
  case "$*" in
    *abci_info*) echo '{"result":{"response":{"version":"v0.2.0"}}}' ;;
    *status*) echo "{\"result\":{\"sync_info\":{\"latest_block_height\":\"$LATEST\"}}}" ;;
    *) return 22 ;;
  esac
}
RPC=https://rpc.example ARCH=amd64 USE_DOCKER=0 STATE_SYNC=$3
PEERS=$(cat "$2")
choose_binaries >/dev/null
jq -r .version <<<"$START"
jq -r 'map(.name) | join(",")' <<<"$STAGE"
"""


@pytest.mark.skipif(subprocess.run(["which", "jq"], capture_output=True).returncode != 0, reason="jq not installed")
@pytest.mark.parametrize("state_sync, latest, start, staged", _SNAPSHOT_CASES)
def test_install_starts_on_the_binary_of_the_snapshot(tmp_path, state_sync, latest, start, staged):
    peers = tmp_path / "peers.json"
    peers.write_text(json.dumps({"binaries": _BINARIES, "stateSync": {"snapshotInterval": 100}}))
    env = {"PATH": os.environ["PATH"], "LATEST": str(latest)}
    args = ["bash", "-c", _CHOOSE, "choose", str(INSTALL_SH), str(peers), "1" if state_sync else "0"]
    r = subprocess.run(args, capture_output=True, text=True, env=env, timeout=30)
    assert r.returncode == 0, r.stderr
    assert r.stdout.splitlines() == [start, staged]


@pytest.mark.parametrize("state_sync, latest, start, staged", [c for c in _SNAPSHOT_CASES if c[0]])
def test_degend_role_starts_on_the_binary_of_the_snapshot(state_sync, latest, start, staged):
    """The degend role (add-node.sh with state sync) picks the same release as install.sh."""
    import jinja2

    tasks = yaml.safe_load((REPO_ROOT / "infra/ansible/roles/degend/tasks/main.yml").read_text())
    block = next(t for t in tasks if t.get("name") == "Binary of the snapshot a state-syncing node restores")
    task = next(t for t in block["block"] if "ansible.builtin.set_fact" in t)
    env = jinja2.Environment()
    ctx = {
        "degend_upgrades": [{"name": b["name"], "height": b["height"]} for b in _BINARIES[1:]],
        "_ss_status": {"json": {"result": {"sync_info": {"latest_block_height": str(latest)}}}},
        "node_snapshot_interval": 100,
    }
    for name, expr in task["vars"].items():
        ctx[name] = env.from_string(expr).render(ctx)
    current = env.from_string(task["ansible.builtin.set_fact"]["degend_current_upgrade"]).render(ctx).strip()
    names = {"v0.1.0": "", "v0.2.0": "v0.2.0"}
    assert current == names[start]
