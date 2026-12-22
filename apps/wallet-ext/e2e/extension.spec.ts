/**
 * P08 §7 E2E with the extension loaded: onboarding → DEGEN from the localnet faucet → send →
 * connect a test dApp → sign a curve buy → ADR-036 sign-in. Requires a running localnet.
 *
 * The faucet service (P09) is not part of this run: the "faucet" step sends from the genesis
 * faucet key of chain/scripts/genesis/test-mnemonics.env (MOCK of the faucet app, TEST ONLY keys).
 */
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  DegenClient,
  LocalSigner,
  Router,
  TxManager,
  buildSignInMessage,
  denomFromTA,
  grindSalt,
  msgs,
  toEmojiAddress,
  toEncodeObjectJson,
  verifyAdr036,
} from '@degen/sdk';

const EXT = fileURLToPath(new URL('../.output/chrome-mv3-dev', import.meta.url));
const MNEMONICS = fileURLToPath(
  new URL('../../../chain/scripts/genesis/test-mnemonics.env', import.meta.url),
);
const DAPP_PORT = 4173;
const DAPP = `http://localhost:${DAPP_PORT}`;
const PASSWORD = 'trench-radio-42';
const DEGEN = 1_000_000n;

function mnemonic(name: string): string {
  const m = new RegExp(`^${name}="([^"]+)"`, 'm').exec(readFileSync(MNEMONICS, 'utf8'));
  if (!m?.[1]) throw new Error(`${name} missing in test-mnemonics.env`);
  return m[1];
}

test.describe.configure({ mode: 'serial' });
test.skip(process.env.DEGEN_E2E !== '1', 'needs a running localnet: DEGEN_E2E=1');

let context: BrowserContext;
let extensionId = '';
let server: Server;
let address = '';
let ta = '';
const client = new DegenClient({ network: 'local' });

test.beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Test dApp</title><h1>Test dApp</h1>');
  }).listen(DAPP_PORT);
  context = await chromium.launchPersistentContext(
    mkdtempSync(join(tmpdir(), 'degen-wallet-e2e-')),
    {
      // Extensions need the full browser in its new headless mode, not the headless shell.
      channel: 'chromium',
      headless: true,
      // CI images with a preinstalled browser of another Playwright revision point at it here.
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    },
  );
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(sw.url()).host;

  // A coin on the curve for the dApp's buy (created by alice, TEST ONLY key).
  const alice = LocalSigner.fromMnemonic(mnemonic('MNEMONIC_ALICE'));
  const lp = await client.getLaunchpadParams();
  const { salt, ta: found } = await grindSalt(alice.address, lp.requiredTaSuffix);
  ta = found;
  const tx = new TxManager({ client, signer: alice, appId: 'pump', pollIntervalMs: 250 });
  const r = await tx.send([
    msgs.launchpad.create({
      creator: alice.address,
      salt,
      symbol: 'WE2E',
      name: 'Wallet e2e coin',
    }),
  ]);
  expect(r.code).toBe(0);
});

test.afterAll(async () => {
  await context?.close();
  server?.close();
});

/** The open approval window that shows a request of this kind (windows close and reopen). */
async function approvalFor(kind: 'connect' | 'tx' | 'arbitrary'): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const p of context.pages()) {
      if (p.isClosed() || !p.url().includes('/approval.html')) continue;
      if (
        await p
          .getByTestId(`request-${kind}`)
          .isVisible()
          .catch(() => false)
      )
        return p;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no approval window with a ${kind} request`);
}

test('onboarding creates a wallet and shows the address', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html?view=tab`);
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByTestId('reveal-phrase').click();
  const words = await page.getByTestId('new-phrase').locator('li .wl-phrase__w').allTextContents();
  expect(words).toHaveLength(12);
  await page.getByRole('button', { name: 'I wrote it down' }).click();
  for (const input of await page.locator('[data-testid^="verify-word-"]').all()) {
    const n = Number((await input.getAttribute('data-testid'))?.replace('verify-word-', ''));
    await input.fill(words[n - 1] as string);
  }
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByTestId('new-password').fill(PASSWORD);
  await page.getByTestId('confirm-password').fill(PASSWORD);
  await page.getByTestId('create-wallet').click();
  await expect(page.getByTestId('your-address')).toBeVisible();
  address = (await page.getByTestId('account-address').textContent())?.trim() ?? '';
  expect(address).toMatch(/^maw1[02-9ac-hj-np-z]{38}$/);
  await expect(page.getByTestId('account-emoji').getByRole('img')).toHaveAttribute(
    'title',
    toEmojiAddress(address),
  );
  await page.getByTestId('open-wallet').click();
  await expect(page.getByTestId('home')).toBeVisible();

  // No plaintext secret anywhere in extension storage.
  const sw = context.serviceWorkers()[0]!;
  const dump = await sw.evaluate(async () => {
    type Area = { get(keys: null): Promise<unknown> };
    const c = (globalThis as unknown as { chrome: { storage: { local: Area; session: Area } } })
      .chrome;
    const local = await c.storage.local.get(null);
    const session = await c.storage.session.get(null);
    return JSON.stringify({ local, session });
  });
  // Single BIP39 words occur in settings ("local"); any 3 consecutive phrase words must not.
  for (let i = 0; i + 3 <= words.length; i++)
    expect(dump).not.toContain(words.slice(i, i + 3).join(' '));
});

test('gets DEGEN from the localnet faucet (MOCK) and sends to bob by his emoji address', async () => {
  const faucet = LocalSigner.fromMnemonic(mnemonic('MNEMONIC_FAUCET'));
  const tx = new TxManager({ client, signer: faucet, appId: 'faucet', pollIntervalMs: 250 });
  const r = await tx.send([
    msgs.bank.send({
      from: faucet.address,
      to: address,
      amount: [{ denom: 'udegen', amount: String(500n * DEGEN) }],
    }),
  ]);
  expect(r.code).toBe(0);

  const page = context.pages().find((p) => p.url().includes('popup.html'))!;
  await expect(page.getByTestId('native-balance')).toContainText('500', { timeout: 30_000 });

  const bob = LocalSigner.fromMnemonic(mnemonic('MNEMONIC_BOB')).address;
  const before = BigInt(await client.getBalance(bob));
  await page.getByRole('link', { name: 'Send' }).first().click();
  // The emoji spelling of bob's address (02 §8.1), pasted the way chat apps send it: spaced, with
  // variation selectors. The wallet resolves it and signs for the maw1 form.
  await page.getByTestId('send-to').fill([...toEmojiAddress(bob)].join('\uFE0F '));
  await expect(page.getByTestId('send-resolved')).toContainText('Emoji address');
  await expect(page.getByTestId('send-resolved')).toContainText(bob);
  await page.getByTestId('send-amount').fill('12.5');
  await page.getByTestId('send-review').click();
  await expect(page.getByTestId('tx-review')).toBeVisible();
  await expect(page.getByTestId('balance-changes')).toContainText('12.5');
  await page.getByTestId('tx-confirm').click();
  await expect(page.getByTestId('tx-result')).toContainText('Confirmed in block');
  expect(BigInt(await client.getBalance(bob)) - before).toBe(12_500_000n);
});

test('blocks a transfer to a token address', async () => {
  const page = context.pages().find((p) => p.url().includes('popup.html'))!;
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByTestId('send-to').fill(ta);
  await expect(page.getByText('This is a token address, not a wallet').first()).toBeVisible();
  await expect(page.getByTestId('send-review')).toBeDisabled();
});

test('connects a dApp, signs a curve buy and an ADR-036 sign-in', async () => {
  const dapp = await context.newPage();
  await dapp.goto(DAPP);
  await dapp.waitForFunction(() => 'degen' in window);

  // Without connect every signing call is refused with 4100.
  const refused = await dapp.evaluate(() =>
    (window as unknown as { degen: { signArbitrary(r: { data: string }): Promise<unknown> } }).degen
      .signArbitrary({ data: 'hi' })
      .then(
        () => 0,
        (e: { code: number }) => e.code,
      ),
  );
  expect(refused).toBe(4100);

  const connecting = dapp.evaluate(() =>
    (window as unknown as { degen: { connect(): Promise<{ address: string }> } }).degen.connect(),
  );
  let approval = await approvalFor('connect');
  await expect(approval.getByTestId('request-origin')).toHaveText(`localhost:${DAPP_PORT}`);
  await approval.getByTestId('request-approve').click();
  expect((await connecting).address).toBe(address);

  // Curve buy built by the dApp (router quote → msgs JSON).
  const quote = await new Router(client.routerSource()).quote({
    denomIn: 'udegen',
    denomOut: denomFromTA(ta),
    amount: 5n * DEGEN,
    side: 'exactIn',
    slippageBps: 100,
    sender: address,
  });
  const buyMsgs = quote.msgs.map(toEncodeObjectJson);
  const buying = dapp.evaluate(
    (m) =>
      (
        window as unknown as {
          degen: { signAndBroadcast(r: unknown): Promise<{ txHash: string; code: number }> };
        }
      ).degen.signAndBroadcast({
        msgs: m,
        memo: 'degen:app=pump;v=1',
      }),
    buyMsgs,
  );
  approval = await approvalFor('tx');
  await expect(approval.getByTestId('balance-changes')).toBeVisible();
  await expect(approval.getByText('Buy on curve').first()).toBeVisible();
  await approval.getByTestId('request-approve').click();
  const res = await buying;
  expect(res.code).toBe(0);
  await expect
    .poll(async () => (await client.getTx(res.txHash))?.code, { timeout: 30_000 })
    .toBe(0);

  // ADR-036 sign-in for this host.
  const message = buildSignInMessage({
    host: `localhost:${DAPP_PORT}`,
    address,
    nonce: 'e2enonce1234',
    issued: new Date().toISOString(),
  });
  const signing = dapp.evaluate(
    (data) =>
      (
        window as unknown as {
          degen: {
            signArbitrary(r: {
              data: string;
            }): Promise<{ signatureBase64: string; pubKey: string }>;
          };
        }
      ).degen.signArbitrary({
        data,
      }),
    message,
  );
  approval = await approvalFor('arbitrary');
  await expect(approval.getByTestId('sign-message')).toContainText('Sign in to');
  await approval.getByTestId('request-approve').click();
  const proof = await signing;
  expect(
    verifyAdr036({
      address,
      pubKey: proof.pubKey,
      signatureBase64: proof.signatureBase64,
      data: message,
    }),
  ).toBe(true);
});
