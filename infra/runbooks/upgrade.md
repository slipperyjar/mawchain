# Upgrade through governance

An upgrade is a `MsgSoftwareUpgrade` with a plan name and a height. At that height the old binary stops,
Cosmovisor switches `current` to `upgrades/<name>/bin/degend` and starts the node. Binary downloads by
Cosmovisor are turned off: Ansible stages the binaries (01 §15).

## 1. Preparation (1–2 days ahead)

1. Release: a `vX.Y.Z` tag → the "Release" workflow builds amd64 and arm64 binaries with `SHA256SUMS` and the image
   `ghcr.io/<owner>/degend:vX.Y.Z`. The same locally: `make -C chain release VERSION=vX.Y.Z`
   (files in `chain/build/release`).
2. The plan name matches the upgrade handler name in the code (`app/upgrades`). By default it is the version.
3. Rehearsal on devnet or e2e: `infra/test/e2e/run.sh up deploy upgrade`.

## 2. Staging the binary and the proposal

```bash
cd infra/ansible
# height: absolute or +N blocks from the current one; account for voting_period (01 §4) plus a margin
./upgrade.sh <env> vX.Y.Z +20000 --propose --vote
```

What the script does:

- puts the binary into `cosmovisor/upgrades/<name>/bin` on every node and checks `degend version` and the sha256;
- checks that Cosmovisor has `DAEMON_ALLOW_DOWNLOAD_BINARIES=false`;
- with `--propose` the first validator submits the proposal with part of the deposit;
- with `--vote` the other validators add to the deposit and vote `yes`;
- records the upgrade in `inventory/<env>/group_vars/all/upgrades.yml` (commit the file) and updates `peers.json`,
  so that new nodes get the right binaries.

For external validators: announce in the channel the version, the height and the link
`https://rpc.<domain>/peers.json`. A node installed via `install.sh` gets the binary on reinstall; otherwise:

```bash
sudo -u degen mkdir -p /home/degen/.degen/cosmovisor/upgrades/<name>/bin
sudo -u degen curl -fL -o /home/degen/.degen/cosmovisor/upgrades/<name>/bin/degend https://rpc.<domain>/bin/degend-vX.Y.Z-linux-amd64
sha256sum /home/degen/.degen/cosmovisor/upgrades/<name>/bin/degend   # compare with peers.json
sudo chmod 0755 /home/degen/.degen/cosmovisor/upgrades/<name>/bin/degend
```

## 3. Checks before the height

```bash
sudo -u degen degend q upgrade plan --home /home/degen/.degen          # the plan exists, the height is right
sudo -u degen degend q gov proposal <id> --home /home/degen/.degen     # PROPOSAL_STATUS_PASSED
ls -l /home/degen/.degen/cosmovisor/upgrades/<name>/bin/degend         # on every node
```

Running `./upgrade.sh <env> vX.Y.Z <same height>` again without flags only stages and checks.

## 4. At the height

- All nodes stop at the plan height and Cosmovisor restarts them on the new binary. A 10–60 s pause.
- Check: `curl -s localhost:26657/abci_info | jq -r .result.response.version` = the new version on all nodes,
  the height grows.

## 5. Rollback

| Situation                                           | Action                                                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The proposal is still in voting and a bug was found | vote `no`/`no_with_veto`; the binary in `upgrades/` does no harm                                                                                                                                             |
| The proposal passed, the height has not come yet    | a new `MsgCancelUpgrade` proposal (expedited if time is short)                                                                                                                                               |
| The new binary panics after the height              | a fixed binary with the same plan name → put it into `upgrades/<name>/bin` on all nodes → `systemctl restart degend`. The old binary will not start after the height (it stops at the same `UPGRADE NEEDED`) |
| The state is corrupted                              | testnet only: [emergency-export.md](emergency-export.md)                                                                                                                                                     |

The data backup before an upgrade is off (`UNSAFE_SKIP_BACKUP=true`): at 150–200 GB it costs disk and time.
Turn it on with `degend_upgrade_backup: true` in the inventory.
