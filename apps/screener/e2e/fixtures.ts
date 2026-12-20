/**
 * E2E helpers: TEST ONLY keys, a fresh curve coin per run, and a Degen Wallet provider for the
 * browser that signs in Node with a local key (02 §5 provider surface, ADR-036 sign-in).
 *
 * Keys are the TEST ONLY public mnemonics of chain/scripts/genesis/test-mnemonics.env: anyone can
 * read them, they only exist on the local network.
 */
import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { DENOM } from '@degen/config';
import { DegenApi } from '@degen/sdk/api';
import { DegenClient } from '@degen/sdk/client';
import * as msgs from '@degen/sdk/msgs';
import { grindSalt } from '@degen/sdk/ta';
import { TxManager } from '@degen/sdk/tx';
import { LocalSigner } from '@degen/sdk/wallet';

export const ALICE = LocalSigner.fromMnemonic(
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash',
);
export const BOB = LocalSigner.fromMnemonic(
  'material word warfare patrol busy transfer load figure left planet one dizzy fortune melody firm have record spring legal expect manage album jelly neck',
);

export const api = new DegenApi({ network: 'local' });
const client = new DegenClient({ network: 'local' });

export interface Coin {
  ta: string;
  symbol: string;
  name: string;
}

/** 5 DEGEN in base units. */
const DEV_BUY = (5n * 10n ** BigInt(DENOM.exponent)).toString();

/** Creates a curve coin with a dev buy as `creator` and waits until the indexer serves it. */
export async function createCoin(creator: LocalSigner): Promise<Coin> {
  const tag = randomBytes(2).toString('hex').toUpperCase();
  const symbol = `SCR${tag}`;
  const name = `Screener e2e ${tag}`;
  const { requiredTaSuffix } = await client.getLaunchpadParams();
  const { salt, ta } = await grindSalt(creator.address, requiredTaSuffix);
  const tx = new TxManager({ client, signer: creator, appId: 'pump', pollIntervalMs: 250 });
  const r = await tx.send([
    msgs.launchpad.create({
      creator: creator.address,
      salt,
      symbol,
      name,
      metadata: { description: 'TEST ONLY coin of the screener e2e.' },
      // a dev buy gives the coin a first trade, so it has candles and stats
      devBuyQuote: DEV_BUY,
    }),
  ]);
  if (r.code !== 0) throw new Error(`create failed: ${r.rawLog}`);
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      await api.token(ta);
      return { ta, symbol, name };
    } catch (e) {
      if (Date.now() > deadline)
        throw new Error(`indexer did not serve ${ta} in 30 s`, { cause: e });
      await new Promise((res) => setTimeout(res, 500));
    }
  }
}

type WalletCall = 'connect' | 'account' | 'signArbitrary';

/**
 * Installs `window.degen` (and answers `degen:requestProvider`) before the app loads. Signing runs
 * in Node through an exposed binding, so the key never enters the page.
 */
export async function installWallet(page: Page, signer: LocalSigner): Promise<void> {
  const account = {
    address: signer.address,
    pubKey: Buffer.from(signer.pubkey).toString('base64'),
    name: null,
  };
  let connected = false;
  await page.exposeFunction('__degenE2EWallet', async (call: WalletCall, data?: string) => {
    if (call === 'connect') {
      connected = true;
      return account;
    }
    if (call === 'account') return connected ? account : null;
    if (typeof data !== 'string') throw new Error('signArbitrary needs data');
    return signer.signArbitrary(data);
  });
  // plain JS source: the test runner's transpiler must not inject helpers into page code
  await page.addInitScript(`(() => {
    const call = (name, data) => window.__degenE2EWallet(name, data);
    const provider = {
      isDegen: true,
      version: 'e2e',
      connect: () => call('connect'),
      disconnect: async () => undefined,
      getAccount: () => call('account'),
      signArbitrary: (req) => call('signArbitrary', req.data),
      signDirect: async () => { throw new Error('the e2e wallet only signs sign-in messages'); },
      signAndBroadcast: async () => { throw new Error('the e2e wallet only signs sign-in messages'); },
      on: () => () => undefined,
    };
    Object.defineProperty(window, 'degen', { value: provider, configurable: true });
    window.addEventListener('degen:requestProvider', () => {
      window.dispatchEvent(new CustomEvent('degen:announceProvider', {
        detail: { info: { name: 'Degen Wallet (e2e)', icon: '', rdns: 'e2e.degen' }, provider },
      }));
    });
  })()`);
}

/** Connects the installed wallet through the app's own connect modal. */
export async function connectWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Connect Degen Wallet' }).click();
  await page.getByRole('dialog', { name: 'Connect wallet' }).waitFor({ state: 'hidden' });
}
