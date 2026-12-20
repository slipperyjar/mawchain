/**
 * The terminal cycle on the localnet (P13 §7 E2E):
 * create a trading wallet → deposit from the main wallet → quick buy from Pulse → 5 fast buys (no
 * sequence mismatch) → sell 50 % → graduation by other accounts → sell through the pool →
 * withdraw to the main wallet. Every HTTP request and WebSocket frame of the tab is recorded and
 * checked for the private key; the latency budget of the session goes to test-results/latency.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { DENOM } from '@degen/config';
import { LocalSigner, denomFromTA, toBase64, fromHex } from '@degen/sdk';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { DEGEN, account, balance, createCoin, graduate, until, walletTrades } from './chain';
import { installKeplr } from './keplr';

test.describe.configure({ mode: 'serial' });

const SYMBOL = `TRM${Date.now().toString(36).slice(-5).toUpperCase()}`;
const PASSWORD = 'trench-e2e-password';
const MAIN = 'BOB' as const;

let context: BrowserContext;
let page: Page;
let ta = '';
let tradingAddress = '';
let privateKeyHex = '';
/** Everything the tab sent: request URLs and bodies, WebSocket frames. */
const outbound: string[] = [];

/** Fails the step when an error toast shows up while `action` runs. */
async function withoutErrors(action: () => Promise<void>) {
  const errors = page.locator('.dg-toast--error');
  const before = await errors.count();
  await action();
  const after = await errors.count();
  if (after > before) throw new Error(`error toast: ${(await errors.last().textContent()) ?? ''}`);
}

async function tradesOf(min: number) {
  return until(async () => {
    const list = await walletTrades(tradingAddress, ta);
    return list.length >= min ? list : null;
  }, 45_000);
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  await installKeplr(context, account(MAIN).signer);
  page = await context.newPage();
  page.on('request', (r) => {
    outbound.push(r.url());
    const body = r.postData();
    if (body) outbound.push(body);
  });
  page.on('websocket', (ws) => {
    outbound.push(ws.url());
    ws.on('framesent', (f) =>
      outbound.push(typeof f.payload === 'string' ? f.payload : f.payload.toString('utf8')),
    );
  });
});

test.afterAll(async () => {
  await context?.close();
});

test('creates a trading wallet and deposits from the main wallet', async () => {
  await page.goto('/pulse?debug=1');
  await expect(page.getByTestId('pulse-col-new')).toBeVisible();
  await page.getByRole('button', { name: /Trading wallet/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Trading wallets' });
  await dialog.getByLabel('Label').fill('Sniper E2E');
  await dialog.getByLabel('Terminal password', { exact: true }).fill(PASSWORD);
  await dialog.getByLabel('Repeat password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Create trading wallet' }).click();
  await expect(dialog.getByTestId('trading-wallet-row')).toHaveCount(1);
  await expect(
    dialog.getByText('Hot wallet in this browser. Keep only what you trade.'),
  ).toBeVisible();

  // export once: the key is shown only after the password and the warning
  await dialog.getByRole('button', { name: 'Export key' }).click();
  const exp = page.getByRole('dialog', { name: /^Export / });
  await exp.getByLabel('Terminal password').fill(PASSWORD);
  await expect(exp.getByRole('button', { name: 'Show private key' })).toBeDisabled();
  await exp.getByText('I understand that anyone with this key can take its funds').click();
  await exp.getByRole('button', { name: 'Show private key' }).click();
  privateKeyHex = ((await exp.getByTestId('exported-key').textContent()) ?? '').trim();
  expect(privateKeyHex).toMatch(/^[0-9a-f]{64}$/);
  tradingAddress = LocalSigner.fromPrivateKey(fromHex(privateKeyHex)).address;
  await page.keyboard.press('Escape');

  const row = page
    .getByRole('dialog', { name: 'Trading wallets' })
    .getByTestId('trading-wallet-row');
  await row.getByRole('button', { name: 'Deposit' }).click();
  const dep = page.getByRole('dialog', { name: /^Deposit to / });
  await dep.getByRole('button', { name: 'Connect main wallet' }).click();
  await page.getByRole('button', { name: 'Connect Keplr' }).click();
  await dep.getByLabel('Amount').fill('1000');
  await withoutErrors(async () => {
    await dep.getByRole('button', { name: 'Deposit', exact: true }).click();
    await until(async () => (await balance(tradingAddress, DENOM.base)) >= 1_000n * DEGEN, 30_000);
  });
  // the deposit dialog steps back to the wallet list once the app has seen the tx land
  await expect(dep).toBeHidden({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Trading wallets' })).toBeHidden();
  await expect(page.getByTestId('trading-chip')).toContainText('1K', { timeout: 30_000 });
});

test('a new coin streams into Pulse and buys with one click', async () => {
  ta = await createCoin('ALICE', SYMBOL);
  const card = page.getByTestId('pulse-col-new').locator(`[data-ta="${ta}"]`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.hover();
  await withoutErrors(async () => {
    await card.getByTestId('quick-buy').click();
    const trades = await tradesOf(1);
    expect(trades[0]?.side).toBe('buy');
    expect(trades[0]?.app).toBe('trade');
  });
});

test('five fast buys land without a sequence mismatch', async () => {
  await page.getByTestId('pulse-col-new').locator(`[data-ta="${ta}"]`).getByRole('link').click();
  await page.waitForURL(`**/t/${ta}`);
  const box = page.getByTestId('trade-box');
  await expect(
    box.getByText('Hot wallet in this browser. Keep only what you trade.'),
  ).toBeVisible();
  await expect(page.getByTestId('risk-line')).toBeVisible();
  await withoutErrors(async () => {
    for (let i = 0; i < 5; i++) await box.getByTestId('buy-preset-0').click();
    const trades = await tradesOf(6);
    expect(trades.filter((t) => t.side === 'buy')).toHaveLength(6);
  });
  await expect(page.getByTestId('position-balance')).not.toHaveText(/^0\b/, { timeout: 15_000 });
});

test('sells half of the position', async () => {
  const box = page.getByTestId('trade-box');
  const denom = denomFromTA(ta);
  const held = await balance(tradingAddress, denom);
  await box.getByRole('tab', { name: 'Sell' }).click();
  await withoutErrors(async () => {
    await box.getByTestId('sell-preset-50').click();
    await tradesOf(7);
    const after = await until(async () => {
      const b = await balance(tradingAddress, denom);
      return b < held ? b : null;
    });
    expect(after).toBe(held - held / 2n);
  });
});

test('sells through the pool after other accounts graduate the coin', async () => {
  const poolId = await graduate(ta);
  expect(poolId).toBeGreaterThan(0);
  const box = page.getByTestId('trade-box');
  await expect(box.getByText(/\(pool\)/)).toBeVisible({ timeout: 45_000 });
  await withoutErrors(async () => {
    await box.getByTestId('sell-preset-100').click();
    const trades = await tradesOf(8);
    expect(trades[0]?.side).toBe('sell');
    expect(trades[0]?.venue).toBe('amm');
    await until(async () => (await balance(tradingAddress, denomFromTA(ta))) === 0n);
  });
});

test('withdraws the DEGEN back to the main wallet', async () => {
  const mainAddress = account(MAIN).signer.address;
  const before = await balance(mainAddress, DENOM.base);
  await page.getByTestId('trading-chip').click();
  await page
    .getByRole('dialog', { name: 'Trading wallets' })
    .getByRole('button', { name: 'Withdraw' })
    .click();
  const wd = page.getByRole('dialog', { name: /^Withdraw from / });
  await wd.getByRole('button', { name: 'MAX' }).click();
  await withoutErrors(async () => {
    await wd.getByRole('button', { name: 'Withdraw', exact: true }).click();
    await until(async () => (await balance(mainAddress, DENOM.base)) > before);
  });
  // what stays behind is the fee reserve minus the withdrawal fee
  expect(await balance(tradingAddress, DENOM.base)).toBeLessThan(DEGEN);
});

test('no request ever carried the private key', async () => {
  expect(outbound.length).toBeGreaterThan(20);
  const needles = [
    privateKeyHex,
    privateKeyHex.toUpperCase(),
    toBase64(fromHex(privateKeyHex)),
    encodeURIComponent(toBase64(fromHex(privateKeyHex))),
  ];
  for (const line of outbound) for (const n of needles) expect(line.includes(n)).toBe(false);
});

test('records the latency budget', async () => {
  const overlay = page.getByTestId('latency-overlay');
  await expect(overlay).toBeVisible();
  const rows = await overlay.locator('tr[data-metric]').evaluateAll((trs) =>
    trs.map((tr) => ({
      metric: tr.getAttribute('data-metric'),
      n: Number(tr.getAttribute('data-n')),
      p50: tr.getAttribute('data-p50') === '' ? null : Number(tr.getAttribute('data-p50')),
      p95: tr.getAttribute('data-p95') === '' ? null : Number(tr.getAttribute('data-p95')),
    })),
  );
  const samples = await overlay.getByTestId('latency-samples').locator('li').allTextContents();
  const report = {
    at: new Date().toISOString(),
    network: 'local',
    trades: rows[0]?.n ?? 0,
    rows,
    samples,
  };
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/latency.json', JSON.stringify(report, null, 2));
  console.log(`latency: ${JSON.stringify(report)}`);
  const click = rows.find((r) => r.metric === 'clickToSent');
  expect(click?.n).toBeGreaterThanOrEqual(8);
});
