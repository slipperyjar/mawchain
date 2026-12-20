/**
 * Names e2e on localnet (P16 §4): register (+ primary in the same tx), records with an NFT avatar,
 * renew, transfer — driven through the UI, checked against the chain REST and the indexer API.
 * TEST ONLY keys from chain/scripts/genesis/test-mnemonics.env sign through the e2e build's
 * in-memory signer (src/e2e-signer.ts); production bundles do not contain it.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { DegenClient, connectWallet, msgs, type Signer } from '@degen/sdk';
import { DegenApi, deriveCollectionAddress, formatName, getNetwork } from '@degen/sdk/core';
import { E2E_MNEMONIC_KEY } from '../src/e2e-signer.ts';
import { tsToMs, DAY_MS } from '../src/lib/time.ts';

const network = getNetwork('local');
const client = new DegenClient({ network });
const api = new DegenApi({ network });

function testMnemonics(): Record<string, string> {
  const file = fileURLToPath(
    new URL('../../../chain/scripts/genesis/test-mnemonics.env', import.meta.url),
  );
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^(MNEMONIC_[A-Z_]+)="([^"]+)"/.exec(line);
    if (m) out[m[1] as string] = m[2] as string;
  }
  return out;
}

const MN = testMnemonics();
const NAME = `e2e${randomBytes(4).toString('hex')}`;
const YEAR_MS = 365 * DAY_MS;

let alice: Signer;
let aliceAddr: string;
let bobAddr: string;
let collection: string;

async function poll<T>(
  what: string,
  fn: () => Promise<T | null | undefined | false>,
  ms = 30_000,
): Promise<T> {
  const until = Date.now() + ms;
  let last: unknown;
  while (Date.now() < until) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${String(last)}` : ''}`);
}

test.beforeAll(async () => {
  await poll('localnet REST', () => client.getNamesParams().then(() => true), 10_000);
  await poll('indexer API', () => api.status().then((s) => s.height > 0), 10_000);

  alice = await connectWallet('local', {
    client,
    mnemonic: MN['MNEMONIC_ALICE'] as string,
    appId: 'names',
  });
  aliceAddr = (await alice.getAccount()).address;
  const bob = await connectWallet('local', { client, mnemonic: MN['MNEMONIC_BOB'] as string });
  bobAddr = (await bob.getAccount()).address;

  // An NFT for the avatar: a one-phase public collection, alice mints #1.
  const salt = randomBytes(32);
  collection = deriveCollectionAddress(aliceAddr, salt);
  await alice.signAndBroadcast([
    msgs.nftlaunch.createCollection({
      creator: aliceAddr,
      salt,
      symbol: 'E2E',
      name: 'E2E Tags',
      baseUri: 'https://example.com/e2e/',
      maxSupply: 10,
      royaltyBps: 0,
      phases: [{ name: 'Public', start: Date.now() - 60_000, price: '1000000', perWalletLimit: 5 }],
    }),
  ]);
  await alice.signAndBroadcast([
    msgs.nftlaunch.mint({ minter: aliceAddr, collection, phaseIndex: 0, quantity: 1 }),
  ]);
  await poll('the indexer to list the NFT', async () => {
    const page = await api.walletNfts(aliceAddr, { collection });
    return page.items.some((n) => n.id === '1');
  });
});

test('register with primary, records with NFT avatar, renew, transfer', async ({
  page,
  request,
}) => {
  await page.addInitScript(
    ([key, mnemonic]) => {
      sessionStorage.setItem(key as string, mnemonic as string);
      sessionStorage.setItem('degen:boot', '1');
    },
    [E2E_MNEMONIC_KEY, MN['MNEMONIC_ALICE']],
  );

  // ---- search → available → register for 2 years, primary in the same tx
  await page.goto(`/?q=${NAME}`);
  await expect(page.getByText('Available')).toBeVisible();
  await page.getByRole('radio', { name: '2 years' }).click();
  // Default is "primary" only for a wallet without one; earlier runs may have left alice a primary.
  await page.getByLabel(/Set as my primary name/).check();
  await expect(page.getByLabel(/Set as my primary name/)).toBeChecked();
  const before = Date.now();
  await page.getByRole('button', { name: 'Claim name' }).click();
  await expect(page.getByText(`${formatName(NAME)} is yours.`)).toBeVisible({ timeout: 60_000 });

  const reg = await client.resolveName(NAME);
  expect(reg?.record?.owner).toBe(aliceAddr);
  expect(reg?.record?.primaryFor).toBe(aliceAddr);
  const exp1 = tsToMs(reg?.record?.expiresAt) as number;
  expect(Math.abs(exp1 - (before + 2 * YEAR_MS))).toBeLessThan(5 * 60_000);
  expect((await client.reverseName(aliceAddr))?.name).toBe(NAME);

  // the app tagged its tx (02 §1.6)
  const txs = (await (
    await request.get(`${network.rest}/cosmos/tx/v1beta1/txs`, {
      params: { query: `message.sender='${aliceAddr}'`, order_by: 'ORDER_BY_DESC', limit: 1 },
    })
  ).json()) as { txs: Array<{ body: { memo: string; messages: Array<{ '@type': string }> } }> };
  expect(txs.txs[0]?.body.memo).toBe('degen:app=names;v=1');
  expect(txs.txs[0]?.body.messages.map((m) => m['@type'])).toEqual([
    '/degen.names.v1.MsgRegister',
    '/degen.names.v1.MsgSetPrimary',
  ]);

  // ---- records: NFT avatar + X + text
  await page.getByRole('link', { name: new RegExp(`Open ${formatName(NAME)}`) }).click();
  await expect(page.getByRole('heading', { name: formatName(NAME) })).toBeVisible();
  await expect(page.getByText('Primary', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove primary' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit records' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator(`[data-avatar="nft:${collection}/1"]`).click();
  await dialog.getByLabel('X', { exact: true }).fill('https://x.com/anon');
  await dialog.getByLabel('Text', { exact: true }).fill('Trench ops since block 1.');
  await dialog.getByRole('button', { name: 'Save records' }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  const rec = await client.resolveName(NAME);
  expect(rec?.record?.records?.avatar).toBe(`nft:${collection}/1`);
  expect(rec?.record?.records?.x).toBe('https://x.com/anon');
  expect(rec?.avatarVerified).toBe(true);
  await expect(page.getByRole('link', { name: 'x.com/anon' })).toBeVisible();
  await expect(page.getByText('Trench ops since block 1.')).toBeVisible();

  // ---- renew for 1 year: expiry moves by exactly 365 days
  await page.getByRole('button', { name: 'Renew', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Renew for 1 year' }).click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 60_000 });
  const ren = await client.resolveName(NAME);
  expect((tsToMs(ren?.record?.expiresAt) as number) - exp1).toBe(YEAR_MS);

  // ---- transfer to bob: resolve + confirm the address
  await page.getByRole('button', { name: 'Transfer' }).click();
  const t = page.getByRole('dialog');
  await t.getByLabel('Recipient').fill(bobAddr);
  await expect(t.getByText(bobAddr, { exact: true })).toBeVisible();
  await t.getByLabel(/I checked the full address/).check();
  await t.getByRole('button', { name: 'Transfer name' }).click();
  await expect(t).toBeHidden({ timeout: 60_000 });
  const moved = await client.resolveName(NAME);
  expect(moved?.record?.owner).toBe(bobAddr);
  expect(moved?.record?.records?.avatar ?? '').toBe('');
  expect(await client.reverseName(aliceAddr)).toBeNull();
  await expect(page.getByRole('button', { name: 'Edit records' })).toBeHidden();

  // ---- the indexer follows (apps show names from it)
  await poll(
    'the indexer to see the new owner',
    async () => (await api.name(NAME))?.owner === bobAddr,
  );

  // ---- /my: alice no longer lists it
  await page.goto('/my');
  await expect(page.getByRole('heading', { name: 'My names' })).toBeVisible();
  await expect(page.getByRole('link', { name: formatName(NAME) })).toHaveCount(0);
});

test('lookalikes of verified names are flagged and punycode is refused', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('degen:boot', '1'));
  await page.goto('/deqen');
  await expect(page.getByText(/looks like the verified name/)).toBeVisible();
  await page.goto('/?q=xn--abc');
  await expect(page.getByText('Fix the rules above to check availability.')).toBeVisible();
});
