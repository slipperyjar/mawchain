---
title: State sync and the network manifest
description: How a new node starts from a snapshot, and what peers.json contains.
---

A node with state sync downloads a recent snapshot of the application state from other nodes
instead of replaying every block. It is ready in minutes. The installer turns it on with
`--state-sync`; this page explains what happens underneath.

## The network manifest

Each public network publishes `peers.json` at `{{peers}}`. The installer, the hub and external
validators read it.

| Field                      | Meaning                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `chainId`                  | `{{chainId}}` for this network                                                                                      |
| `genesis`                  | URL and sha256 of `genesis.json`                                                                                    |
| `binaries`                 | The genesis binary first, then every upgrade in height order; each with a version, a height and sha256 per platform |
| `cosmovisor`               | Version and sha256 of Cosmovisor                                                                                    |
| `seeds`, `persistentPeers` | Public full nodes only; validators are hidden behind them                                                           |
| `endpoints`                | Public RPC, REST and gRPC                                                                                           |
| `stateSync`                | RPC servers, `trustHeight`, `trustHash`, `trustPeriod`, `snapshotInterval`                                          |
| `dockerImage`              | The node image without a tag; the tag equals the binary version                                                     |

The trust point is refreshed every 10 minutes. `trustHeight = 0` with an empty `trustHash` means
there is none yet: the installer then takes the block 2,000 below the tip from the RPC.

## Which binary to start with

A snapshot can be older than the last upgrade. The node starts on the binary with the largest
height not above the snapshot height, and the later binaries are staged for Cosmovisor in
`upgrades/<name>/bin/`, so the node switches by itself when it reaches each upgrade height. The
installer handles this; check the sha256 of anything you download by hand.

## Configure it by hand

In `~/.degen/config/config.toml`:

```toml
[statesync]
enable = true
rpc_servers = "{{rpcHostPort}},{{rpcHostPort}}"   # two servers, from stateSync.rpcServers
trust_height = <trustHeight from peers.json>
trust_hash = "<trustHash from peers.json>"
trust_period = "<trustPeriod from peers.json>"
```

`trust_period` is two thirds of the unbonding time. Then set `seeds` and `persistent_peers` in the
`[p2p]` section from the manifest and start the node.

## When state sync fails

- **No snapshots found**: peers may not have taken one yet. Wait for the next `snapshotInterval` or
  pick other RPC servers from the manifest.
- **Trust hash mismatch**: the trust point went stale. Fetch `peers.json` again.
- **App hash mismatch after sync**: you started on the wrong binary version. Compare the version at
  the snapshot height with `binaries` in the manifest.
