/**
 * The faucet's view of the chain: its hot wallet (FAUCET_MNEMONIC, signed in memory with the SDK's
 * LocalSigner), the balance, one `MsgMultiSend` per batch through the SDK `TxManager` (local
 * sequence, gas cache, memo `degen:app=faucet;v=1`) and tx lookups for confirmation.
 */
import { DENOM } from '@degen/config';
import {
  DegenClient,
  LocalSigner,
  TxManager,
  getNetwork,
  type EncodeObject,
  type IndexedTxResult,
} from '@degen/sdk';
import type { FaucetEnv } from './env.ts';

export interface Output {
  address: string;
  amount: bigint;
}

export interface ChainPort {
  readonly address: string;
  balance(): Promise<bigint>;
  /**
   * Signs and broadcasts one MultiSend (CheckTx only). `onHash` gets the tx hash right before the
   * broadcast. Rejects with the SDK `TxError` when CheckTx refuses it (nothing was included) and
   * with any other error when the outcome is unknown (network).
   */
  sendBatch(outputs: Output[], onHash: (hash: string) => void): Promise<{ txHash: string }>;
  getTx(hash: string): Promise<IndexedTxResult | null>;
}

const MSG_MULTI_SEND = '/cosmos.bank.v1beta1.MsgMultiSend';

export function multiSendMsg(from: string, outputs: Output[]): EncodeObject {
  const total = outputs.reduce((a, o) => a + o.amount, 0n);
  return {
    typeUrl: MSG_MULTI_SEND,
    value: {
      inputs: [{ address: from, coins: [{ denom: DENOM.base, amount: total.toString() }] }],
      outputs: outputs.map((o) => ({
        address: o.address,
        coins: [{ denom: DENOM.base, amount: o.amount.toString() }],
      })),
    },
  };
}

export function createChain(
  env: Pick<FaucetEnv, 'env' | 'rpcUrl' | 'restUrl' | 'mnemonic'>,
): ChainPort {
  if (!env.mnemonic) throw new Error('FAUCET_MNEMONIC is not set');
  const network = getNetwork(env.env, { rpc: env.rpcUrl, rest: env.restUrl });
  const client = new DegenClient({ network, timeoutMs: 10_000 });
  const signer = LocalSigner.fromMnemonic(env.mnemonic);
  const tx = new TxManager({
    client,
    signer,
    address: signer.address,
    appId: 'faucet',
    pollIntervalMs: 1000,
  });
  return {
    address: signer.address,
    balance: async () => BigInt(await client.getBalance(signer.address, DENOM.base)),
    sendBatch: async (outputs, onHash) => {
      const r = await tx.send([multiSendMsg(signer.address, outputs)], {
        waitForInclusion: false,
        // one gas cache entry per recipient count: simulate once per size, then reuse
        gasHint: `outputs:${outputs.length}`,
        onStatus: (s, hash) => {
          if (s === 'broadcasting' && hash) onHash(hash);
        },
      });
      return { txHash: r.txHash };
    },
    getTx: (hash) => client.getTx(hash),
  };
}
