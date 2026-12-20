/**
 * The attester's Degen side: queries through the SDK DegenClient and messages signed in memory with the operator key
 * (ATTESTER_MNEMONIC) through the SDK TxManager (memo `degen:app=bridge;v=1`). The guardian key, when configured,
 * signs MsgPause only.
 */
import { bridgeV1 } from '@degen/proto-ts';
import { DegenClient, LocalSigner, TxError, TxManager, getNetwork, msgs } from '@degen/sdk';
import type { AttesterEnv } from './env.ts';
import { type DegenPort, type ExternalDeposit, RejectedError, TransientError } from './ports.ts';

/** Chain refusals that mean "the bridge or this route is stopped right now": retry later, keep the cursor. */
const TRANSIENT = new Set(['ErrBridgePaused', 'ErrChainDisabled', 'ErrAssetDisabled']);
const DUPLICATE_VOTE = new Set(['ErrDuplicateVote', 'ErrAlreadyProcessed']);

function classify(e: unknown, duplicates: Set<string>): 'duplicate' {
  if (e instanceof TxError) {
    if (e.errorName && duplicates.has(e.errorName)) return 'duplicate';
    if (e.errorName && TRANSIENT.has(e.errorName)) throw new TransientError(e.errorName);
    if (e.codespace === 'bridge') throw new RejectedError(e.errorName ?? e.rawLog);
    // sdk codespace (fees, sequence, gas): the node or our account, not the payload.
    throw new TransientError(e.message);
  }
  throw new TransientError(e instanceof Error ? e.message : String(e));
}

export function createDegen(
  env: Pick<AttesterEnv, 'env' | 'rpcUrl' | 'restUrl' | 'mnemonic' | 'guardian'>,
): DegenPort {
  const network = getNetwork(env.env, { rpc: env.rpcUrl, rest: env.restUrl });
  const client = new DegenClient({ network, timeoutMs: 15_000 });
  const signer = LocalSigner.fromMnemonic(env.mnemonic);
  const tx = new TxManager({
    client,
    signer,
    address: signer.address,
    appId: 'bridge',
    pollIntervalMs: 500,
  });
  const guardian = env.guardian ? LocalSigner.fromMnemonic(env.guardian.mnemonic) : null;
  // One operator account, one sequence: votes and signatures from different loops go out one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => undefined);
    return p;
  };
  const guardianTx = guardian
    ? new TxManager({
        client,
        signer: guardian,
        address: guardian.address,
        appId: 'bridge',
        pollIntervalMs: 500,
      })
    : null;

  return {
    address: signer.address,
    params: () => client.getBridgeParams(),
    status: () => client.getBridgeStatus(),
    gasBalance: async () => BigInt(await client.getBalance(signer.address)),
    inbound: (chain, txId, idx) => client.getBridgeInbound(chain, txId, idx),
    outbound: (id) => client.getBridgeOutbound(id),
    outboundsByStatus: (chain, status) => client.getBridgeOutboundsByStatus(chain, status),
    limits: (ta) => client.getBridgeLimits(ta),
    async submitInbound(d: ExternalDeposit) {
      const m = msgs.bridge.submitInbound({
        attester: signer.address,
        chain: d.chain,
        originTxId: d.originTxId,
        eventIndex: d.eventIndex,
        originAsset: d.originAsset,
        amount: d.amount,
        recipient: d.recipient,
        depositNonce: d.nonce,
      });
      try {
        await exclusive(() => tx.send([m]));
        return 'submitted';
      } catch (e) {
        return classify(e, DUPLICATE_VOTE);
      }
    },
    async submitOutboundSig(id, signature) {
      const m = msgs.bridge.submitOutboundSig({
        attester: signer.address,
        outboundId: id,
        signature,
      });
      try {
        await exclusive(() => tx.send([m]));
        return 'submitted';
      } catch (e) {
        return classify(e, new Set(['ErrDuplicateSignature']));
      }
    },
    async pause(reason) {
      if (!guardian || !guardianTx) throw new Error('no guardian key on this attester');
      const r = await guardianTx.send([msgs.bridge.pause({ guardian: guardian.address, reason })]);
      return r.txHash;
    },
  };
}

export const OUTBOUND = bridgeV1.OutboundStatus;
export const INBOUND = bridgeV1.InboundStatus;
