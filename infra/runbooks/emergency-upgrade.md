# Emergency upgrade: ship a fix fast

When a bug must be fixed before a normal upgrade (1 h voting, 01 §4) can run: a module exploit, a
chain-halting panic, a consensus bug. Two paths; pick by the question "does the fix change how
already-committed blocks would execute?"

| Path                                        | When                                                                                                             | Time                                 |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A. Coordinated binary swap at a halt height | the fix only changes future behaviour (a check that rejects the exploit, a panic fix) and keeps the store layout | 15–30 min with the team's validators |
| B. Expedited governance upgrade             | the fix needs a store migration or a new module (an upgrade handler)                                             | ≥ 15 min voting + staging, ~1 h      |

Never ship a binary that would compute a different app hash for an **already committed** block:
nodes that replay history (state sync, new full nodes) would fork. Path A is safe only because every
validator switches at the same height `H` and the old binary never executes past `H`.

## 0. Before anything

1. Stop the bleeding first: bridge exploits → guardian pause (`bridge.md` §1); any other module →
   [module-vulnerability.md](module-vulnerability.md) §1 (halt at a height).
2. Open an incident thread in the operators' channel; one person drives, one writes the timeline.
3. Keep the fix private until it is deployed on more than 2/3 of the voting power (the exploit is
   public once the patch is).

## A. Coordinated binary swap

1. Build the patch release from a private branch: `make -C chain release VERSION=vX.Y.Z+1`, or the
   "Release" workflow on a tag. Record the sha256.
2. Test it: `make -C chain test`, `security/scripts/chain-deep.sh` with `RAPID_CHECKS=1000`
   (quick), and a replay of the current devnet state (`degend export` on RPC-2 → `degend start`
   from that export on a spare host must reach the same app hash at the next block).
3. Choose `H` = current height + enough blocks for staging (≥ 300 blocks ≈ 5 min).
4. Halt every node at `H`:
   ```bash
   cd infra/ansible
   ansible validators:rpc:seed -i inventory/<env> -b -m lineinfile \
     -a "path=/home/degen/.degen/config/app.toml regexp='^halt-height' line='halt-height = <H>'"
   ansible validators:rpc:seed -i inventory/<env> -b -m systemd -a 'name=degend state=restarted'
   ```
5. Stage the patched binary in the **active** Cosmovisor folder: set `degend_version` (genesis
   folder) or the `version` of the last entry of `inventory/<env>/group_vars/all/upgrades.yml` to
   `vX.Y.Z+1`, then `./deploy.sh <env> --limit validators:rpc:seed`. The role verifies the sha256.
6. After all nodes stopped at `H`: set `halt-height = 0` (same `lineinfile` with `0`) and start them.
   External validators get the binary and the height in the channel and in `peers.json`.
7. Check: `abci_info.version` = `vX.Y.Z+1` on every node, the height grows, the exploit transaction
   now fails (`degend tx … --dry-run` with the attacker's message).

## B. Expedited governance upgrade

1. Release and test as in A.1–A.2, with an upgrade handler named after the version (`app/upgrades`).
2. Stage with `./upgrade.sh <env> vX.Y.Z+1 +1200` (no flags: stage and check only), then submit
   the proposal as **expedited** from a validator (`upgrade.sh --propose` submits a normal one, and
   `tx upgrade software-upgrade` has no expedited flag):
   ```bash
   cat > emergency.json <<JSON
   {
     "messages": [{
       "@type": "/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade",
       "authority": "$(degend q auth module-account gov -o json | jq -r .account.value.address)",
       "plan": { "name": "vX.Y.Z+1", "height": "<H>", "info": "" }
     }],
     "deposit": "5000000000udegen",
     "title": "Emergency vX.Y.Z+1",
     "summary": "Security fix",
     "expedited": true
   }
   JSON
   degend tx gov submit-proposal emergency.json --from <validator> --chain-id <chain-id> \
     --gas auto --gas-adjustment 1.3
   ```
   (`expedited_min_deposit` = 5000 DEGEN, voting 15 min, 01 §4), then every validator votes `yes`.
   The chain must be running to vote: do not set a halt height before the proposal passes.
3. Then [upgrade.md](upgrade.md) §3–§4.

## Afterwards

- Publish a post-mortem without exploit details until every external validator upgraded.
- Add the regression test to the module and write the timeline in a private security advisory (GitHub → Security → Advisories → New draft advisory); publish it after the fix is live.
- If balances were moved by the exploit, decide (team) whether to leave them (testnet) or restart
  from an export ([emergency-export.md](emergency-export.md)); announce the decision on the hub.
