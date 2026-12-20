"""Jinja filters of the Degen Chain playbooks (P04).

Pure functions without Ansible imports in their logic, so tests/test_filters.py can call them
directly. Money never passes through here as a float: amounts stay strings of base units.
"""

from __future__ import annotations

import json
import re
from typing import Any, Iterable, Mapping

NODE_GROUPS = ("validators", "rpc", "seed")
_NODE_ID_RE = re.compile(r"^[0-9a-f]{40}$")
_SECTION_RE = re.compile(r"^\s*\[([^\[\]]+)\]\s*$")
_KEY_RE = re.compile(r"^(\s*)([A-Za-z0-9_.\-]+)(\s*=\s*)(.*)$")


class FilterError(ValueError):
    """Raised for invalid input; Ansible shows the message as the task failure."""


def _toml_value(value: Any) -> str:
    """Encodes a scalar or a list of scalars as a TOML value (one line)."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        # JSON strings are valid TOML basic strings (same escapes, \\uXXXX included).
        return json.dumps(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(_toml_value(v) for v in value) + "]"
    raise FilterError(f"unsupported TOML value {value!r} ({type(value).__name__}); floats are not allowed")


def toml_patch(text: str, overrides: Mapping[str, Any]) -> str:
    """Sets `section.key = value` in a CometBFT/SDK TOML file and returns the new text.

    Keys without a dot live before the first section. Every key must already exist in the
    reference file (chain/config-templates, P01), so a renamed option fails loudly instead of
    being appended where the node ignores it.
    """
    wanted: dict[tuple[str, str], Any] = {}
    for full_key, value in overrides.items():
        section, _, key = full_key.rpartition(".")
        wanted[(section, key)] = value
    found: set[tuple[str, str]] = set()
    section = ""
    out = []
    for line in text.splitlines(keepends=True):
        m = _SECTION_RE.match(line)
        if m:
            section = m.group(1).strip()
            out.append(line)
            continue
        k = _KEY_RE.match(line)
        if k and not line.lstrip().startswith("#") and (section, k.group(2)) in wanted:
            ident = (section, k.group(2))
            if ident in found:
                raise FilterError(f"key {'.'.join(filter(None, ident))} appears twice")
            found.add(ident)
            eol = "\n" if line.endswith("\n") else ""
            out.append(f"{k.group(1)}{k.group(2)}{k.group(3)}{_toml_value(wanted[ident])}{eol}")
            continue
        out.append(line)
    missing = sorted(".".join(filter(None, i)) for i in wanted if i not in found)
    if missing:
        raise FilterError("keys not found in the reference config: " + ", ".join(missing))
    return "".join(out)


def node_role(host: str, groups: Mapping[str, Iterable[str]]) -> str:
    """validator | rpc | seed for a node host; fails if a host sits in zero or several node groups."""
    roles = [g for g in NODE_GROUPS if host in groups.get(g, [])]
    if len(roles) != 1:
        raise FilterError(f"{host} must be in exactly one of {', '.join(NODE_GROUPS)} (is in: {roles or 'none'})")
    return {"validators": "validator", "rpc": "rpc", "seed": "seed"}[roles[0]]


def host_ip(hostvars: Mapping[str, Mapping[str, Any]], host: str) -> str:
    """Public address of a host: `public_ip` when set, otherwise `ansible_host`, otherwise the name."""
    hv = hostvars.get(host, {})
    return str(hv.get("public_ip") or hv.get("ansible_host") or host)


def host_ips(groups: Mapping[str, Iterable[str]], hostvars: Mapping[str, Mapping[str, Any]], *names: str) -> list[str]:
    """Sorted unique public addresses of every host in the given groups."""
    hosts = {h for n in names for h in groups.get(n, [])}
    return sorted({host_ip(hostvars, h) for h in hosts})


def peer_address(node_id: str, address: str, port: int = 26656) -> str:
    if not _NODE_ID_RE.match(node_id or ""):
        raise FilterError(f"invalid node id {node_id!r}")
    host = f"[{address}]" if ":" in address else address
    return f"{node_id}@{host}:{int(port)}"


def peer_list(
    hosts: Iterable[str],
    hostvars: Mapping[str, Mapping[str, Any]],
    exclude: str | Iterable[str] = (),
    port: int = 26656,
) -> list[str]:
    """`id@ip:port` of the hosts (their `degen_node_id` fact), skipping `exclude`, in inventory order."""
    skip = {exclude} if isinstance(exclude, str) else set(exclude)
    out = []
    for h in hosts:
        if h in skip:
            continue
        node_id = hostvars.get(h, {}).get("degen_node_id")
        if not node_id:
            raise FilterError(f"{h} has no degen_node_id fact (did node_config run on it?)")
        out.append(peer_address(node_id, host_ip(hostvars, h), port))
    return out


def node_ids(hosts: Iterable[str], hostvars: Mapping[str, Mapping[str, Any]], exclude: str | Iterable[str] = ()) -> list[str]:
    skip = {exclude} if isinstance(exclude, str) else set(exclude)
    return [hostvars[h]["degen_node_id"] for h in hosts if h not in skip]


_ARCH = {"x86_64": "amd64", "amd64": "amd64", "aarch64": "arm64", "arm64": "arm64"}


def host_archs(hosts: Iterable[str], hostvars: Mapping[str, Mapping[str, Any]]) -> list[str]:
    """Sorted Go architectures (amd64, arm64) of the hosts, from their gathered facts.

    Role defaults such as degen_arch are not visible through hostvars, so the facts are read here.
    """
    out = set()
    for h in hosts:
        hv = hostvars.get(h, {})
        arch = (hv.get("ansible_facts") or {}).get("architecture") or hv.get("ansible_architecture")
        if not arch:
            raise FilterError(f"{h} has no architecture fact (gather_facts off?)")
        if arch not in _ARCH:
            raise FilterError(f"{h}: unsupported architecture {arch}")
        out.add(_ARCH[arch])
    return sorted(out)


def resolve_allocations(allocations: Mapping[str, Any], addresses: Mapping[str, str], prefix: str) -> dict:
    """Replaces `{"key": name}` recipients with `{"address": addresses[name]}` (01 §4, chain/SETUP.md §6).

    On public networks keys never live on the coordinator: every named account is given by its
    address in the inventory (`genesis_addresses`). Shares, module and validator recipients stay.
    """
    out = json.loads(json.dumps(allocations))
    missing = []
    for cat in out.get("categories", []):
        for r in cat.get("recipients", []):
            if "key" not in r:
                continue
            name = r.pop("key")
            addr = addresses.get(name)
            if not addr:
                missing.append(name)
                continue
            if not re.fullmatch(rf"{re.escape(prefix)}1[02-9ac-hj-np-z]{{38,58}}", addr):
                raise FilterError(f"genesis_addresses.{name}: {addr!r} is not a {prefix}1… address")
            r["address"] = addr
    if missing:
        raise FilterError("genesis_addresses has no address for: " + ", ".join(sorted(set(missing))))
    return out


def validator_self_stake(stake: Any, exponent: int, reserve_whole_coins: int = 1000) -> str:
    """Validator share minus a fee reserve of `reserve_whole_coins`, in base units (integers only)."""
    s = int(str(stake).strip())
    reserve = int(reserve_whole_coins) * 10 ** int(exponent)
    if s <= reserve:
        raise FilterError(f"validator share {s} does not cover the fee reserve {reserve}")
    return str(s - reserve)


def peers_manifest(
    network: str,
    chain_id: str,
    genesis: Mapping[str, str],
    seeds: list[str],
    persistent_peers: list[str],
    endpoints: Mapping[str, Any],
    binaries: list[Mapping[str, Any]],
    cosmovisor: Mapping[str, Any],
    state_sync: Mapping[str, Any],
    updated_at: str,
    docker_image: str = "",
) -> dict:
    """peers.json of 02 §13 (schema: infra/public/peers.schema.json)."""
    if not seeds and not persistent_peers:
        raise FilterError("peers.json needs at least one seed or persistent peer")
    for p in [*seeds, *persistent_peers]:
        node_id, _, rest = p.partition("@")
        if not _NODE_ID_RE.match(node_id) or not rest:
            raise FilterError(f"invalid peer {p!r}")
    if not binaries:
        raise FilterError("peers.json needs the genesis binary")
    manifest = {
        "schemaVersion": 1,
        "network": network,
        "chainId": chain_id,
        "updatedAt": updated_at,
        "genesis": {"url": genesis["url"], "sha256": genesis["sha256"]},
        "binaries": [dict(b) for b in binaries],
        "cosmovisor": dict(cosmovisor),
        "seeds": list(seeds),
        "persistentPeers": list(persistent_peers),
        "endpoints": {
            "rpc": list(endpoints["rpc"]),
            "rest": list(endpoints["rest"]),
            "grpc": list(endpoints["grpc"]),
        },
        "stateSync": dict(state_sync),
    }
    if docker_image:
        # Repository only: the tag of a release is its binary version (02 §13).
        if ":" in docker_image.rsplit("/", 1)[-1] or "@" in docker_image:
            raise FilterError(f"dockerImage {docker_image!r} must not carry a tag or digest")
        manifest["dockerImage"] = docker_image
    return manifest


class FilterModule:
    def filters(self):
        return {
            "degen_toml_patch": toml_patch,
            "degen_node_role": node_role,
            "degen_host_ip": host_ip,
            "degen_host_ips": host_ips,
            "degen_host_archs": host_archs,
            "degen_peer_address": peer_address,
            "degen_peer_list": peer_list,
            "degen_node_ids": node_ids,
            "degen_resolve_allocations": resolve_allocations,
            "degen_validator_self_stake": validator_self_stake,
            "degen_peers_manifest": peers_manifest,
        }
