/**
 * TEST ONLY wallet for the e2e: a `window.degen` provider (02 §5 shape) whose methods call back
 * into Node through `page.exposeFunction`. Node rebuilds the msgs from proto3 JSON, signs with a
 * genesis test mnemonic and broadcasts through the SDK `TxManager`, keeping the memo the app's
 * SDK adapter built (`degen:app=swap;v=1`). Every request is recorded for assertions.
 */
import type { Page } from '@playwright/test';
import { LocalSigner, TxError, TxManager, fromEncodeObjectJson, toBase64 } from '@degen/sdk';
import type { EncodeObjectJson } from '@degen/types';
import { client } from './chain.ts';

export interface SentTx {
  memo: string;
  typeUrls: string[];
  txHash: string;
  code: number;
}

export interface TestWallet {
  address: string;
  sent: SentTx[];
}

export async function installTestWallet(page: Page, mnemonic: string): Promise<TestWallet> {
  const key = LocalSigner.fromMnemonic(mnemonic);
  const tx = new TxManager({ client, signer: key, pollIntervalMs: 250 });
  const account = { address: key.address, pubKey: toBase64(key.pubkey), name: null };
  const wallet: TestWallet = { address: key.address, sent: [] };

  await page.exposeFunction('__degenE2E', async (op: string, payload: unknown) => {
    if (op === 'account') return account;
    if (op === 'signArbitrary') return key.signArbitrary((payload as { data: string }).data);
    if (op !== 'send') throw new Error(`unsupported op ${op}`);
    const req = payload as { msgs: EncodeObjectJson[]; memo?: string };
    const msgs = req.msgs.map((m) => fromEncodeObjectJson(m));
    const typeUrls = msgs.map((m) => m.typeUrl);
    try {
      const r = await tx.send(msgs, { memo: req.memo ?? '' });
      wallet.sent.push({ memo: req.memo ?? '', typeUrls, txHash: r.txHash, code: 0 });
      return { txHash: r.txHash, code: 0, height: r.height, rawLog: r.rawLog };
    } catch (e) {
      if (!(e instanceof TxError)) throw e;
      wallet.sent.push({ memo: req.memo ?? '', typeUrls, txHash: e.txHash ?? '', code: e.txCode });
      return { txHash: e.txHash ?? '', code: e.txCode || 1, height: null, rawLog: e.rawLog };
    }
  });

  await page.addInitScript(() => {
    type Bridge = (op: string, payload?: unknown) => Promise<unknown>;
    const call: Bridge = (op, payload) =>
      (window as unknown as { __degenE2E: Bridge }).__degenE2E(op, payload);
    Object.defineProperty(window, 'degen', {
      configurable: true,
      value: {
        isDegen: true,
        version: 'e2e',
        connect: () => call('account'),
        disconnect: async () => undefined,
        getAccount: () => call('account'),
        signAndBroadcast: (req: unknown) => call('send', req),
        signDirect: () => Promise.reject(new Error('signDirect is not used by Swap')),
        signArbitrary: (req: unknown) => call('signArbitrary', req),
        on: () => () => undefined,
      },
    });
  });
  return wallet;
}

/** Connects the injected wallet through the app's own connect modal. */
export async function connect(page: Page) {
  const header = page.getByRole('button', { name: /^Connect$/ });
  await header.first().click();
  await page.getByRole('button', { name: 'Connect Degen Wallet' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
}
