# The network halted: no 2/3 of the votes

**Symptoms.** Alert `DegenChainHalted` (height has not grown for 60 s) or `DegenValidatorsMissing`. In Grafana the height
is stuck on all nodes. RPC answers, but `latest_block_height` does not change.

## 1. How many validators are alive

The network runs while more than 2/3 of the voting power signs. With 4 equal validators that is 3 of 4. Two down
halt the network.

```bash
# from the controller: height and version on all nodes
ansible validators:rpc:seed -i inventory/<env> -b -m shell \
  -a 'curl -s localhost:26657/status | jq -c "{h: .result.sync_info.latest_block_height, catching_up: .result.sync_info.catching_up}"; curl -s localhost:26657/abci_info | jq -r .result.response.version'
```

On any live node see who votes in the current round:

```bash
curl -s localhost:26657/dump_consensus_state | jq '.result.round_state.height_vote_set[0].prevotes_bit_array'
```

(this method is closed by the proxy from outside, but available on the node itself).

## 2. Causes and what to do

| What you see                                                       | Cause                                        | Action                                                                                                        |
| ------------------------------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `systemctl status degend` → inactive/failed on 2+ validators       | the server rebooted, OOM, a manual stop      | `sudo systemctl start degend`, read the log                                                                   |
| `CONSENSUS FAILURE!!!` and `wrong Block.Header.AppHash` in the log | state divergence (different binaries)        | compare `abci_info.version` on all nodes, see [upgrade.md](upgrade.md)                                        |
| `UPGRADE "<name>" NEEDED at height` in the log                     | the upgrade height, no new binary            | stage the binary: `./upgrade.sh <env> <version> <height>` (without `--propose`), Cosmovisor restarts the node |
| `n_peers` = 0 on validators                                        | firewall, IPs changed, RPC and seed are down | `sudo ufw status`, check `persistent_peers` in `config.toml`, rerun `./deploy.sh <env> --limit validators`    |
| Disk at 100%                                                       | see [disk-full.md](disk-full.md)             | —                                                                                                             |
| Clocks drifted                                                     | no NTP                                       | `chronyc tracking`, `sudo systemctl restart chrony`                                                           |

## 3. Coordinated restart

If the nodes are alive but consensus is stuck in rounds (`round` grows, no blocks):

1. Make sure everyone has the same binary (`abci_info.version`) and `genesis.json` (sha256).
2. Restart validators one at a time with a 10–20 s pause:
   ```bash
   ansible validators -i inventory/<env> -b -f 1 -m systemd -a 'name=degend state=restarted'
   ```
3. Do not run `unsafe-reset-all` on a validator: it wipes `priv_validator_state.json` and opens the way to a
   double sign. If the node state is corrupted, restore it through state sync as a full node, and
   bring `priv_validator_state.json` back from the backup with the highest height.

## 4. Afterwards

- The height grows, `DegenChainHalted` has cleared.
- Post the cause and the downtime in the operators' channel.
