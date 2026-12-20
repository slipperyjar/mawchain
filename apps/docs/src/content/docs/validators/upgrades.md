---
title: Upgrades
description: How chain upgrades are announced, voted and applied with Cosmovisor or Docker.
---

Chain upgrades go through governance (`x/upgrade`). Each one has a plan name such as `v0.2.0` and a
halt height.

## The flow

1. A software upgrade proposal is submitted with the plan name and height. On the testnet the
   voting period is one hour, an expedited vote 15 minutes.
2. Stakers vote. Delegators who do not vote inherit the vote of their validator.
3. If the proposal passes, every node halts at the planned height and waits for the new binary.
4. The new binary starts, runs the store migrations of the plan and the chain continues.

Upgrades are announced on the hub's network page with the version, the height and the binary URLs.
The manifest `{{peers}}` lists every binary with its sha256.

## With Cosmovisor (the installer's default)

Put the new binary in place before the height:

```bash
NAME=v0.2.0
sudo -u degen mkdir -p /home/degen/.degen/cosmovisor/upgrades/$NAME/bin
sudo -u degen curl -fsSLo /home/degen/.degen/cosmovisor/upgrades/$NAME/bin/degend <binary url from peers.json>
sha256sum /home/degen/.degen/cosmovisor/upgrades/$NAME/bin/degend   # compare with peers.json
sudo -u degen chmod +x /home/degen/.degen/cosmovisor/upgrades/$NAME/bin/degend
```

Cosmovisor switches to it at the halt height by itself. Check afterwards with
`curl -s localhost:26657/abci_info | jq .result.response.version`.

## With Docker

Docker mode has no Cosmovisor. When the node halts at the upgrade height, set `DEGEND_IMAGE` in
`/opt/degen-node/.env` to the new version and restart:

```bash
docker compose -f /opt/degen-node/docker-compose.validator.yml up -d
```

## If something goes wrong

- The node halts with `UPGRADE "<name>" NEEDED`: the new binary is missing or not executable.
- The node panics right after the upgrade: you started the new binary **before** the height, or an
  old one after it. Use the binary that matches the height.
- Never "fix" a halt by starting the same validator key on a second machine. See
  [Double signing](/validators/run-a-validator/#5-double-signing-never-run-one-key-twice).
