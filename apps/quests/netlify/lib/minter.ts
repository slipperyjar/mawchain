/**
 * The badge minter: the creator key of the soulbound badge collections (`BADGE_MINTER_MNEMONIC`).
 * It is the only server key of the block and holds gas only. Mints go out as `MsgAdminMint`
 * (x/nftlaunch, 01 §10; one NFT to each recipient, up to 100 per message) through the SDK
 * `TxManager` with the memo `degen:app=quests;v=1` (02 §1.6).
 */
import {
  DegenClient,
  LocalSigner,
  TxManager,
  getNetwork,
  msgs,
  type EncodeObject,
} from '@degen/sdk';
import type { QuestsEnv } from './env.ts';

export interface MintBatch {
  collection: string;
  recipients: string[];
}

export interface Minter {
  readonly address: string;
  /**
   * Signs and broadcasts one tx with a `MsgAdminMint` per collection and waits for the block.
   * `onHash` gets the hash right before the broadcast. Rejects with the SDK `TxError` when the chain
   * refused it, with any other error when the outcome is unknown (network, timeout).
   */
  mint(batches: MintBatch[], onHash: (hash: string) => void): Promise<{ txHash: string }>;
  /** Code of an included tx, or null while the chain does not know it. */
  txCode(hash: string): Promise<number | null>;
}

export const MAX_RECIPIENTS = 100;

export function adminMintMsgs(creator: string, batches: MintBatch[]): EncodeObject[] {
  return batches.map((b) =>
    msgs.nftlaunch.adminMint({ creator, collection: b.collection, recipients: b.recipients }),
  );
}

export function createMinter(
  env: Pick<QuestsEnv, 'env' | 'rpcUrl' | 'restUrl' | 'minterMnemonic'>,
): Minter {
  if (!env.minterMnemonic) throw new Error('BADGE_MINTER_MNEMONIC is not set');
  const network = getNetwork(env.env, { rpc: env.rpcUrl, rest: env.restUrl });
  const client = new DegenClient({ network, timeoutMs: 10_000 });
  const signer = LocalSigner.fromMnemonic(env.minterMnemonic);
  const tx = new TxManager({
    client,
    signer,
    address: signer.address,
    appId: 'quests',
    pollIntervalMs: 700,
    inclusionTimeoutMs: 20_000,
  });
  return {
    address: signer.address,
    async mint(batches, onHash) {
      const r = await tx.send(adminMintMsgs(signer.address, batches), {
        gasHint: `badges:${batches.reduce((n, b) => n + b.recipients.length, 0)}`,
        onStatus: (s, hash) => {
          if (s === 'broadcasting' && hash) onHash(hash);
        },
      });
      return { txHash: r.txHash };
    },
    async txCode(hash) {
      const t = await client.getTx(hash);
      return t ? t.code : null;
    },
  };
}
