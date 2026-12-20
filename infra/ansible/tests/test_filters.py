"""Unit tests of filter_plugins/degen.py."""

from __future__ import annotations

import json

import pytest

NODE_A = "a" * 40
NODE_B = "b" * 40


def test_toml_patch_sets_existing_keys(filters, repo_root):
    text = (repo_root / "chain/config-templates/config.toml").read_text()
    out = filters.toml_patch(
        text,
        {
            "moniker": "val-1",
            "p2p.seeds": "x@1.2.3.4:26656",
            "p2p.pex": False,
            "p2p.max_num_inbound_peers": 80,
            "tx_index.indexer": "null",
            "rpc.cors_allowed_origins": ["https://degen.example"],
        },
    )
    assert 'moniker = "val-1"' in out
    assert 'seeds = "x@1.2.3.4:26656"' in out
    assert "pex = false" in out
    assert "max_num_inbound_peers = 80" in out
    assert 'cors_allowed_origins = ["https://degen.example"]' in out
    # Untouched lines keep their bytes.
    assert out.count("\n") == text.count("\n")


def test_toml_patch_unknown_key_fails(filters, repo_root):
    text = (repo_root / "chain/config-templates/app.toml").read_text()
    with pytest.raises(filters.FilterError, match="api.no_such_option"):
        filters.toml_patch(text, {"api.no_such_option": True})


def test_toml_patch_rejects_floats(filters):
    with pytest.raises(filters.FilterError, match="floats"):
        filters.toml_patch("[a]\nb = 1\n", {"a.b": 0.5})


def test_toml_patch_escapes_strings(filters):
    out = filters.toml_patch('[p2p]\nexternal_address = ""\n', {"p2p.external_address": 'x"\n'})
    assert 'external_address = "x\\"\\n"' in out


def test_node_role(filters):
    groups = {"validators": ["v1"], "rpc": ["r1"], "seed": ["s1"]}
    assert filters.node_role("v1", groups) == "validator"
    assert filters.node_role("r1", groups) == "rpc"
    with pytest.raises(filters.FilterError):
        filters.node_role("x", groups)
    with pytest.raises(filters.FilterError):
        filters.node_role("v1", {"validators": ["v1"], "rpc": ["v1"]})


def test_peer_list_and_ips(filters):
    hv = {
        "v1": {"degen_node_id": NODE_A, "ansible_host": "10.0.0.1"},
        "r1": {"degen_node_id": NODE_B, "ansible_host": "10.0.0.2", "public_ip": "203.0.113.5"},
        "r6": {"degen_node_id": NODE_B, "ansible_host": "2001:db8::1"},
    }
    assert filters.peer_list(["v1", "r1"], hv, exclude="v1") == [f"{NODE_B}@203.0.113.5:26656"]
    assert filters.peer_list(["r6"], hv) == [f"{NODE_B}@[2001:db8::1]:26656"]
    assert filters.host_ips({"a": ["v1"], "b": ["r1", "v1"]}, hv, "a", "b") == ["10.0.0.1", "203.0.113.5"]
    with pytest.raises(filters.FilterError, match="degen_node_id"):
        filters.peer_list(["x"], {"x": {}})
    with pytest.raises(filters.FilterError, match="node id"):
        filters.peer_address("XYZ", "1.2.3.4")


def test_resolve_allocations(filters, repo_root):
    allocations = json.loads((repo_root / "chain/scripts/genesis/allocations.json").read_text())
    keys = sorted({r["key"] for c in allocations["categories"] for r in c.get("recipients", []) if "key" in r})
    assert keys, "allocations.json is expected to name keys"
    addr = "maw1" + "q" * 38
    out = filters.resolve_allocations(allocations, {k: addr for k in keys}, "maw")
    recipients = [r for c in out["categories"] for r in c.get("recipients", [])]
    assert not any("key" in r for r in recipients)
    assert sum(1 for r in recipients if r.get("address") == addr) == sum(
        1 for c in allocations["categories"] for r in c.get("recipients", []) if "key" in r
    )
    # The input is not mutated.
    assert any("key" in r for c in allocations["categories"] for r in c.get("recipients", []))
    with pytest.raises(filters.FilterError, match="no address for"):
        filters.resolve_allocations(allocations, {}, "maw")
    with pytest.raises(filters.FilterError, match="is not a maw1"):
        filters.resolve_allocations(allocations, {k: "cosmos1" + "q" * 38 for k in keys}, "maw")


def test_validator_self_stake_is_integer(filters):
    assert filters.validator_self_stake("5000000000000", 6) == "4999000000000"
    assert filters.validator_self_stake(10**30, 18) == str(10**30 - 1000 * 10**18)
    with pytest.raises(filters.FilterError):
        filters.validator_self_stake("1000000000", 6)


def _manifest(filters, **kw):
    args = dict(
        network="devnet",
        chain_id="degen-devnet-1",
        genesis={"url": "https://rpc.devnet.degen.example/genesis.json", "sha256": "0" * 64},
        seeds=[f"{NODE_A}@203.0.113.1:26656"],
        persistent_peers=[f"{NODE_B}@203.0.113.2:26656"],
        endpoints={
            "rpc": ["https://rpc.devnet.degen.example"],
            "rest": ["https://rest.devnet.degen.example"],
            "grpc": ["grpc.devnet.degen.example:443"],
        },
        binaries=[
            {
                "name": "genesis",
                "version": "v0.1.0",
                "height": 1,
                "assets": {
                    "linux/amd64": {
                        "url": "https://rpc.devnet.degen.example/bin/degend-v0.1.0-linux-amd64",
                        "sha256": "1" * 64,
                    }
                },
            }
        ],
        cosmovisor={
            "version": "v1.7.3",
            "assets": {
                "linux/amd64": {
                    "url": "https://rpc.devnet.degen.example/bin/cosmovisor-v1.7.3-linux-amd64.tar.gz",
                    "sha256": "2" * 64,
                }
            },
        },
        state_sync={
            "enabled": True,
            "rpcServers": ["https://rpc.devnet.degen.example", "https://rpc.devnet.degen.example"],
            "trustHeight": 0,
            "trustHash": "",
            "trustPeriod": "16h0m0s",
            "snapshotInterval": 1000,
        },
        updated_at="2026-12-08T12:00:00Z",
        docker_image="ghcr.io/slipperyjar/degend",
    )
    args.update(kw)
    return filters.peers_manifest(**args)


def test_peers_manifest_matches_schema(filters, peers_schema):
    manifest = _manifest(filters)
    peers_schema.validate(manifest)
    assert manifest["schemaVersion"] == 1
    assert manifest["dockerImage"] == "ghcr.io/slipperyjar/degend"


def test_peers_manifest_rejects_bad_input(filters):
    with pytest.raises(filters.FilterError, match="invalid peer"):
        _manifest(filters, seeds=["nope@1.2.3.4:26656"])
    with pytest.raises(filters.FilterError, match="at least one"):
        _manifest(filters, seeds=[], persistent_peers=[])
    with pytest.raises(filters.FilterError, match="tag"):
        _manifest(filters, docker_image="ghcr.io/slipperyjar/degend:v0.1.0")


def test_host_archs(filters):
    hv = {
        "a": {"ansible_facts": {"architecture": "x86_64"}},
        "b": {"ansible_facts": {"architecture": "aarch64"}},
        "c": {"ansible_architecture": "x86_64"},
    }
    assert filters.host_archs(["a", "b", "c"], hv) == ["amd64", "arm64"]
    with pytest.raises(filters.FilterError, match="architecture fact"):
        filters.host_archs(["x"], {"x": {}})
    with pytest.raises(filters.FilterError, match="unsupported"):
        filters.host_archs(["m"], {"m": {"ansible_facts": {"architecture": "mips"}}})
