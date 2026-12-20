# Emergency halt and restart from export (testnet only)

A last resort when the network cannot be brought back by an upgrade: corrupted state, a bug in an upgrade handler,
1/3+ of the validators lost for good. The network restarts with a new `chain-id` from a state export. Block history
starts over; balances and tokens are kept. **This is never done on mainnet.**

## 0. Decision and announcement

1. The protocol team makes the decision. Announce in the operators' channel and on the hub: the halt time, the new
   `chain-id` (`degen-testnet-2` and so on), what happens to campaign points.
2. The new `chain-id` goes into `packages/config/chain.json` → `pnpm codegen` → commit. Apps,
   the indexer and the faucet switch together with it.

## 1. Stop the network at a single height

If the network is still running, stop it at a pre-announced height `H`:

```bash
ansible validators:rpc:seed -i inventory/<env> -b -m lineinfile \
  -a "path=/home/degen/.degen/config/app.toml regexp='^halt-height' line='halt-height = <H>'"
ansible validators:rpc:seed -i inventory/<env> -b -m systemd -a 'name=degend state=restarted'
```

The nodes stop after block `H`. If the network has already halted, `H` is the last committed height
(`curl -s localhost:26657/status | jq .result.sync_info.latest_block_height`).

## 2. Export on one node (RPC-2)

```bash
ssh degenops@<rpc-2>
sudo systemctl stop degend
sudo -u degen degend export --home /home/degen/.degen --height <H> --for-zero-height > /tmp/export-<H>.json
sha256sum /tmp/export-<H>.json
```

Copy the file to the controller as `infra/ansible/artifacts/<env>/export-<H>.json`.

## 3. New genesis

```bash
jq --arg id "<new chain-id>" --arg t "$(date -u -d '+30 min' +%Y-%m-%dT%H:%M:%SZ)" \
  '.chain_id = $id | .genesis_time = $t | .initial_height = "1"' \
  artifacts/<env>/export-<H>.json > artifacts/<env>/genesis.json
/path/to/degend genesis validate artifacts/<env>/genesis.json
sha256sum artifacts/<env>/genesis.json
```

If the state needs a fix (dropping a broken module, parameters), it is done here with `jq` and
must be recorded in DECISIONS.md.

## 4. Roll out

```bash
./genesis.sh <env> --reset            # asks for the old chain-id: wipes data, keys stay
```

`--reset` deletes `artifacts/<env>/genesis.json`. To roll out the **ready** genesis from the export instead of
a new ceremony, put it back before the second step:

```bash
ansible-playbook -i inventory/<env> reset.yml -e genesis_reset_confirm=<old chain-id>
cp artifacts/<env>/genesis-from-export.json artifacts/<env>/genesis.json
./deploy.sh <env>                     # distributes genesis.json, checks sha256, starts nodes, updates peers.json
```

Validator keys (`priv_validator_key.json`) stay the same: the export has the same validators.
`priv_validator_state.json` is zeroed by the reset; this is safe because the new network's heights start at 1.

## 5. Afterwards

- Blocks are produced, `peers.json` shows the new `chain-id` and the genesis sha256.
- For external validators: reinstall with `install.sh --state-sync`, or replace `genesis.json` and run
  `unsafe-reset-all` on their nodes (their `priv_validator_key.json` stays).
- The indexer reindexes from scratch (P06); the hub and the faucet are switched over.
