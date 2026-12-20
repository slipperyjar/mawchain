/**
 * Quests e2e on localnet (P17 §6): sign-in → link X (local mock) → faucet → deploy a coin →
 * Verify "Deploy a coin" → points → a referral completes 5 on-chain quests → the inviter qualifies →
 * badge claim (a soulbound NFT lands in the wallet and a `MsgSend` of it is rejected).
 *
 * TEST ONLY keys: the faucet genesis key (chain/scripts/genesis/test-mnemonics.env) funds fresh
 * random wallets; the browser signs with the e2e build's in-memory signer (src/e2e-signer.ts),
 * which production bundles do not contain.
 *
 * MOCK: X OAuth needs real X app keys, so "Link X" is simulated by writing the `x_links` row that
 * the API's OAuth callback would write (02 §6). Everything else runs for real: ADR-036 sign-in, the
 * session cookie, the functions, the indexer checks and the badge mint.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import postgres from 'postgres';
import {
  DegenClient,
  LocalSigner,
  Router,
  TxError,
  connectWallet,
  denomFromTA,
  deriveCollectionAddress,
  grindSalt,
  msgs,
  type EncodeObject,
  type Signer,
} from '@degen/sdk';
import { DegenApi, getNetwork } from '@degen/sdk/core';
import { E2E_MNEMONIC_KEY } from '../src/e2e-signer.ts';
import { migrate } from '../tools/migrate.ts';
import { createBadgeCollections } from '../tools/badges.ts';

const network = getNetwork('local');
const client = new DegenClient({ network });
const api = new DegenApi({ network });
const router = new Router(client.routerSource());
const DEGEN = 10n ** BigInt(network.denom.exponent);
const native = network.denom.base;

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
const RUN = randomBytes(3).toString('hex');
const mnemonic = {
  inviter: LocalSigner.generateMnemonic(),
  invitee: LocalSigner.generateMnemonic(),
  minter: process.env['E2E_MINTER_MNEMONIC'] as string,
};
const addr = {
  inviter: LocalSigner.fromMnemonic(mnemonic.inviter).address,
  invitee: LocalSigner.fromMnemonic(mnemonic.invitee).address,
  minter: LocalSigner.fromMnemonic(mnemonic.minter).address,
};

const questsDb = postgres(process.env['QUESTS_E2E_DB_URL'] as string, {
  max: 1,
  prepare: false,
  onnotice: () => undefined,
});
const indexerDb = postgres(process.env['E2E_INDEXER_DB_URL'] as string, {
  max: 1,
  onnotice: () => undefined,
});

let faucet: Signer;
let faucetAddr: string;
let refCode = '';
let inviterPage: Page;

/** The e2e database is created on first use (the localnet Postgres has only the indexer's). */
async function ensureDatabase(url: string) {
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.slice(1));
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`unexpected database name ${name}`);
  u.pathname = '/postgres';
  const admin = postgres(u.toString(), { max: 1, onnotice: () => undefined });
  try {
    const [r] = await admin`select 1 from pg_database where datname = ${name}`;
    if (!r) await admin.unsafe(`create database ${name}`);
  } finally {
    await admin.end();
  }
}

async function poll<T>(
  what: string,
  fn: () => Promise<T | null | undefined | false>,
  ms = 60_000,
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
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${String(last)}` : ''}`);
}

async function send(signer: Signer, list: EncodeObject[], gasHint?: string) {
  const r = await signer.signAndBroadcast(list, gasHint ? { gasHint } : undefined);
  if (r.code !== 0) throw new Error(`tx failed: ${r.rawLog}`);
  return r;
}

/** Waits until the indexer has caught up with the chain height of a tx. */
async function indexed(height: number | null) {
  if (height === null) throw new Error('the tx was not included');
  await poll(
    `the indexer at height ${height}`,
    async () => (await api.status()).height >= height,
    60_000,
  );
}

/** MOCK of the API's X OAuth callback (02 §6): an aged, followed X account. */
async function linkX(address: string, handle: string) {
  await indexerDb`
    insert into x_links (address, x_user_id, handle, x_created_at, followers)
    values (${address}, ${`e2e-${RUN}-${handle}`}, ${handle}, now() - interval '400 days', 50)
    on conflict (address) do update set handle = excluded.handle`;
}

/** A page that signs with the given TEST ONLY mnemonic. */
async function walletPage(browser: Browser, words: string): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript(
    ([key, m]) => {
      sessionStorage.setItem(key as string, m as string);
      sessionStorage.setItem('degen:boot', '1');
    },
    [E2E_MNEMONIC_KEY, words],
  );
  return context.newPage();
}

/** Connect is done by the e2e signer; sign in (ADR-036), link X (mock), reload: the gate joins. */
async function signInAndJoin(page: Page, address: string, handle: string, path = '/') {
  await page.goto(path);
  await expect(page.getByTestId('gate-1')).toHaveAttribute('data-state', 'done');
  await page.getByTestId('gate-2').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('gate-2')).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('gate-3')).toHaveAttribute('data-state', 'now');
  await linkX(address, handle);
  await page.reload();
  await expect(page.getByTestId('gate')).toBeHidden();
  await expect(page.getByTestId('quest-s1-link-x')).toHaveAttribute('data-state', 'done');
}

/** Presses Verify until the server credits the quest (the indexer may still be a block behind). */
async function verify(page: Page, id: string) {
  const card = page.getByTestId(`quest-${id}`);
  await card.scrollIntoViewIfNeeded();
  for (let i = 0; i < 8; i++) {
    await card.getByRole('button', { name: 'Verify' }).click();
    await expect(card).not.toHaveAttribute('data-state', 'verifying');
    if ((await card.getAttribute('data-state')) === 'done') return;
    await page.waitForTimeout(2500);
  }
  await expect(card).toHaveAttribute('data-state', 'done');
}

const points = async (page: Page) =>
  Number((await page.getByTestId('my-points').innerText()).replace(/\D/g, ''));

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  await poll('localnet REST', () => client.getLaunchpadParams().then(() => true), 20_000);
  await poll('indexer API', () => api.status().then((s) => s.height > 0), 20_000);

  // a fresh campaign database: migrations, season 1 live from now, the faucet key is the faucet
  await ensureDatabase(process.env['QUESTS_E2E_DB_URL'] as string);
  await questsDb`drop schema if exists public cascade`;
  await questsDb`create schema public`;
  await migrate(questsDb, () => undefined);
  faucet = await connectWallet('local', {
    client,
    mnemonic: MN['MNEMONIC_FAUCET'] as string,
    appId: 'quests',
  });
  faucetAddr = (await faucet.getAccount()).address;
  await questsDb`update seasons set active = true, starts_at = now() - interval '1 minute',
                 ends_at = now() + interval '56 days' where id = 's1'`;
  await questsDb`update app_config set value = ${questsDb.json([faucetAddr])} where key = 'faucet_addresses'`;

  // "faucet": test DEGEN for both players (the first funder is the faucet address) and gas for the minter
  const r = await send(faucet, [
    msgs.bank.send({
      from: faucetAddr,
      to: addr.inviter,
      amount: { denom: native, amount: (200n * DEGEN).toString() },
    }),
    msgs.bank.send({
      from: faucetAddr,
      to: addr.invitee,
      amount: { denom: native, amount: (25_000n * DEGEN).toString() },
    }),
    msgs.bank.send({
      from: faucetAddr,
      to: addr.minter,
      amount: { denom: native, amount: (100n * DEGEN).toString() },
    }),
  ]);
  await indexed(r.height);

  // the soulbound badge collections, created by the minter key
  await createBadgeCollections(questsDb, {
    env: 'local',
    mnemonic: mnemonic.minter,
    season: 's1',
    log: () => undefined,
  });
});

test.afterAll(async () => {
  await questsDb.end();
  await indexerDb.end();
});

test('inviter: sign in, link X, faucet and a deployed coin earn points', async ({ browser }) => {
  inviterPage = await walletPage(browser, mnemonic.inviter);
  const page = inviterPage;
  await signInAndJoin(page, addr.inviter, `e2ea${RUN}`);
  await expect.poll(() => points(page)).toBe(50);

  // funded by the faucet address → "Get test DEGEN"
  await verify(page, 's1-get-degen');
  await expect.poll(() => points(page)).toBe(100);

  // not deployed yet: Verify says so and keeps the card open
  const deploy = page.getByTestId('quest-s1-deploy-coin');
  await deploy.getByRole('button', { name: 'Verify' }).click();
  await expect(deploy.getByText(/Not done yet/)).toBeVisible();
  await expect(deploy).toHaveAttribute('data-state', 'todo');

  // deploy a coin from Node with the inviter's key
  const inviter = await connectWallet('local', {
    client,
    mnemonic: mnemonic.inviter,
    appId: 'pump',
  });
  const lp = await client.getLaunchpadParams();
  const { salt } = await grindSalt(addr.inviter, lp.requiredTaSuffix);
  const tx = await send(inviter, [
    msgs.launchpad.create({
      creator: addr.inviter,
      salt,
      symbol: 'QSTA',
      name: `Quests e2e ${RUN}`,
      metadata: { description: 'TEST ONLY' },
    }),
  ]);
  await indexed(tx.height);

  await verify(page, 's1-deploy-coin');
  await expect(deploy.getByText('+200 points.')).toBeVisible();
  await expect.poll(() => points(page)).toBe(300);
  await expect(page.getByTestId('my-rank')).toContainText('#');

  // one ledger row per credit: link X, faucet, deploy
  const [led] = await questsDb<Array<{ n: string }>>`
    select count(*)::text as n from ledger where address = ${addr.inviter}`;
  expect(led?.n).toBe('3');

  // the referral link
  await page.getByRole('link', { name: 'Referrals' }).first().click();
  const link = await page.getByTestId('ref-link').locator('p').first().innerText();
  refCode = new URL(link).searchParams.get('ref') ?? '';
  expect(refCode).toMatch(/^[a-z0-9]{6,16}$/);
});

test('invitee: joins through the link, completes 5 on-chain quests, the inviter qualifies', async ({
  browser,
}) => {
  const page = await walletPage(browser, mnemonic.invitee);
  await signInAndJoin(page, addr.invitee, `e2eb${RUN}`, `/?ref=${refCode}`);
  // the code was bound once, at join, and removed from the address bar
  expect(new URL(page.url()).searchParams.get('ref')).toBeNull();
  const [p] = await questsDb<
    Array<{ referrer: string | null }>
  >`select referrer from profiles where address = ${addr.invitee}`;
  expect(p?.referrer).toBe(addr.inviter);

  // five on-chain quests from Node with the invitee's key
  const invitee = await connectWallet('local', {
    client,
    mnemonic: mnemonic.invitee,
    appId: 'pump',
  });
  const lp = await client.getLaunchpadParams();
  const { salt, ta } = await grindSalt(addr.invitee, lp.requiredTaSuffix);
  await send(invitee, [
    msgs.launchpad.create({
      creator: addr.invitee,
      salt,
      symbol: 'QSTB',
      name: `Quests e2e B ${RUN}`,
      metadata: { description: 'TEST ONLY' },
    }),
  ]);
  const q = await router.quote({
    denomIn: native,
    denomOut: denomFromTA(ta),
    amount: 20_000n * DEGEN,
    side: 'exactIn',
    slippageBps: 300,
    sender: addr.invitee,
  });
  expect(q.completesCurve).toBe(true);
  await send(invitee, q.msgs, q.gasHint);

  const name = `qst${RUN}`;
  await send(invitee, [
    msgs.names.register({ owner: addr.invitee, name, years: 1 }),
    msgs.names.setPrimary({ owner: addr.invitee, name }),
  ]);

  const validator = (await api.validators()).find((v) => v.status === 'bonded')?.operator as string;
  await send(invitee, [
    msgs.staking.delegate({
      delegator: addr.invitee,
      validator,
      amount: { denom: native, amount: (20n * DEGEN).toString() },
    }),
  ]);

  const nftSalt = randomBytes(32);
  const collection = deriveCollectionAddress(faucetAddr, nftSalt);
  await send(faucet, [
    msgs.nftlaunch.createCollection({
      creator: faucetAddr,
      salt: nftSalt,
      symbol: 'QSTN',
      name: 'Quests e2e drop',
      baseUri: 'https://example.com/quests-e2e/',
      maxSupply: 10,
      royaltyBps: 0,
      phases: [{ name: 'Public', start: Date.now() - 60_000, price: '1000000', perWalletLimit: 5 }],
    }),
  ]);
  const mint = await send(invitee, [
    msgs.nftlaunch.mint({ minter: addr.invitee, collection, phaseIndex: 0, quantity: 1 }),
  ]);
  await indexed(mint.height);

  for (const id of [
    's1-deploy-coin',
    's1-coin-graduated',
    's1-primary-name',
    's1-stake',
    's1-nft-mint',
  ])
    await verify(page, id);

  // the 5th on-chain quest qualified the referral: the inviter got the invite reward once
  const [r] = await questsDb<
    Array<{ status: string }>
  >`select status from referrals where referred = ${addr.invitee}`;
  expect(r?.status).toBe('qualified');

  const a = inviterPage;
  await a.reload();
  await expect(a.getByTestId('ref-qualified')).toHaveText(/1\/1 qualified/);
  await expect(a.getByText('QUALIFIED', { exact: true })).toBeVisible();
  await a.getByRole('link', { name: 'Quests' }).first().click();
  await expect.poll(() => points(a)).toBe(600);
  await expect(a.getByTestId('quest-s1-invite')).toContainText('1 QUALIFIED');
});

test('badge: the claim mints a soulbound NFT that cannot be sent', async () => {
  const page = inviterPage;
  await page.getByRole('link', { name: 'Badges' }).first().click();
  const card = page.getByTestId('badge-s1-recruit');
  await expect(card).toHaveAttribute('data-status', 'eligible');
  await card.getByRole('button', { name: 'Claim' }).click();
  await expect(card).toHaveAttribute('data-status', 'minted', { timeout: 90_000 });
  await expect(card.getByRole('link', { name: 'View mint' })).toBeVisible();

  // pressing again is not possible, and the claim row is single
  const [c] = await questsDb<Array<{ n: string; tx: string | null }>>`
    select count(*)::text as n, max(tx_hash) as tx from badge_claims where address = ${addr.inviter} and badge_id = 's1-recruit'`;
  expect(c?.n).toBe('1');

  // the NFT is in the wallet (indexer) and on chain
  const [b] = await questsDb<
    Array<{ collection: string }>
  >`select collection from badges where id = 's1-recruit'`;
  const badgeCollection = b?.collection as string;
  const item = await poll('the badge in the wallet', async () => {
    const page = await api.walletNfts(addr.inviter, { collection: badgeCollection });
    return page.items[0];
  });
  expect(item.owner).toBe(addr.inviter);
  const col = await client.getCollection(badgeCollection);
  expect(col?.collection?.transferable).toBe(false);

  // soulbound: x/nftlaunch rejects the transfer in the ante (01 §10, code 19)
  const inviter = await connectWallet('local', {
    client,
    mnemonic: mnemonic.inviter,
    appId: 'wallet',
  });
  const attempt = inviter
    .signAndBroadcast([
      msgs.nft.send({
        sender: addr.inviter,
        receiver: faucetAddr,
        collection: badgeCollection,
        nftId: item.id,
      }),
    ])
    .then(
      (res) => ({ codespace: /nftlaunch/.test(res.rawLog) ? 'nftlaunch' : '', code: res.code }),
      (e: unknown) =>
        e instanceof TxError ? { codespace: e.codespace, code: e.txCode } : Promise.reject(e),
    );
  expect(await attempt).toEqual({ codespace: 'nftlaunch', code: 19 });
});
