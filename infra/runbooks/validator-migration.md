# Moving a validator to another server without double sign

**The main rule:** at any moment `priv_validator_key.json` runs on exactly one machine.
If the old server "comes back to life" with the same key, both sign the same block → double sign → slashing and a permanent tombstone.

## 1. Prepare the new server (the old one keeps signing)

1. Buy a server (see `infra/SETUP.md`, the AUP section), write down the IP.
2. You **do not need to add it as RPC or seed**: use a separate line in `[validators]`
   with a new name, but do not run the ceremony yet; it is simpler to bring it up as a full node:
   ```bash
   ./add-node.sh <env> validator <new-ip> val-1b --moniker <same moniker> --state-sync --user root
   ```
   The node syncs; it has its own `priv_validator_key.json` and is **not** a validator (its key is not
   registered anywhere).
3. Wait for `catching_up=false` on the new node.

## 2. Stop the old validator and make sure it does not sign

```bash
ssh degenops@<old-ip>
sudo systemctl stop degend
sudo systemctl disable degend          # so it does not come up after a reboot
sudo mv /home/degen/.degen/config/priv_validator_key.json /root/priv_validator_key.json.moved
```

Check on any node that signatures from the validator address are gone (2–3 blocks):

```bash
ADDR=$(sudo -u degen jq -r .address /root/priv_validator_key.json.moved 2>/dev/null || true)
curl -s localhost:26657/block | jq -r '.result.block.last_commit.signatures[].validator_address' | grep -c "$ADDR"
```

Expect 0. If the old server's provider is unreachable (the server "hangs"), treat it as dangerous: the key cannot
be removed, so **do not move the key** until the server is deleted at the provider or powered off from the panel.

## 3. Move the key and the signing state

Copy from the controller or from the offline backup (`backup-validator-keys.yml`, the `.age` file):

- `priv_validator_key.json` → `/home/degen/.degen/config/` on the new server;
- `priv_validator_state.json` **from the old server** (the last signed height) →
  `/home/degen/.degen/data/` on the new one. If there is no such file, keep the new one, but start only after
  the network has moved 2+ blocks past the old server's last signature.

```bash
sudo install -o degen -g degen -m 0600 priv_validator_key.json /home/degen/.degen/config/
sudo systemctl restart degend
```

## 4. Check

- Signatures from the validator address are back in `last_commit.signatures`.
- `DegenValidatorMissedBlocks` has cleared.
- Delete the old server at the provider. In the inventory remove the old server's line, rename the new one if
  you like, then run `./deploy.sh <env>` (this updates `persistent_peers`, monitoring and peers.json).

A key that was passed through a chat or email counts as compromised: create a new validator key
(`MsgEditValidator` does not change the key; you need a new validator and a move of the delegations).
