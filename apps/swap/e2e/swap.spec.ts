/**
 * Swap on a live localnet (P10 §7): the quote the UI shows is what the chain does, to the base
 * unit. Scenarios run in order and share chain state:
 *   1. DEGEN → coin on its bonding curve;
 *   2. the coin graduates while the page is open: toast, then the same pair routes through the pool;
 *   3. coin → coin through DEGEN (two hops);
 *   4. add and remove liquidity on the graduation pool;
 *   5. create a pool (and the form refuses a coin still on its curve).
 */
import { expect, test, type Page } from '@playwright/test';
import { DENOM } from '@degen/config';
import { DEGEN, balance, bob, createCoin, graduate, MNEMONIC } from './chain.ts';
import { connect, installTestWallet, type TestWallet } from './wallet.ts';

const MEMO = 'degen:app=swap;v=1';

test.describe.configure({ mode: 'serial' });
test.skip(process.env.DEGEN_E2E !== '1', 'needs a running localnet: DEGEN_E2E=1 (pnpm dev:stack)');

let coinA: { ta: string; denom: string };
let coinB: { ta: string; denom: string };
let coinC: { ta: string; denom: string };
let poolA = 0;
let poolB = 0;

test.beforeAll(async () => {
  test.setTimeout(240_000);
  expect(await balance(bob.address, DENOM.base), 'bob needs DEGEN (genesis)').toBeGreaterThan(
    500n * DEGEN,
  );
  coinA = await createCoin('SWPA');
  coinB = await createCoin('SWPB');
  coinC = await createCoin('SWPC');
  poolB = await graduate(coinB.denom);
});

async function open(page: Page, path: string): Promise<TestWallet> {
  const wallet = await installTestWallet(page, MNEMONIC.bob);
  await page.goto(path);
  await connect(page);
  return wallet;
}

/** Waits for a quote from `venue` and returns its exact numbers. */
async function readyQuote(page: Page, venue: 'curve' | 'amm') {
  const preview = page.getByTestId('quote-preview');
  await expect(preview).toHaveAttribute('data-venue', venue);
  await expect(page.getByTestId('swap-cta')).toHaveAttribute('data-state', 'swap');
  return {
    expectedOut: BigInt((await page.getByTestId('expected-out').getAttribute('data-value')) ?? '0'),
    amountIn: BigInt((await preview.getAttribute('data-amount-in')) ?? '0'),
  };
}

/** Clicks Swap and waits until the tx is in a block (the form clears the amount). */
async function swapAndWait(page: Page) {
  await page.getByTestId('swap-cta').click();
  await expect(page.getByTestId('swap-in-amount')).toHaveValue('', { timeout: 60_000 });
}

test('swaps DEGEN into a coin on its curve; the result equals the quote', async ({ page }) => {
  const wallet = await open(page, `/?in=udegen&out=${coinA.denom}&amount=40`);
  const q = await readyQuote(page, 'curve');
  expect(q.amountIn).toBe(40n * DEGEN);
  const before = await balance(bob.address, coinA.denom);
  await swapAndWait(page);
  expect((await balance(bob.address, coinA.denom)) - before).toBe(q.expectedOut);
  expect(wallet.sent.at(-1)).toMatchObject({ memo: MEMO, code: 0 });
  // The pair panel charts the coin and lists the trade.
  await expect(page.getByTestId('pair-panel')).toBeVisible();
});

test('announces graduation and then routes the pair through the pool', async ({ page }) => {
  await open(page, `/?in=udegen&out=${coinA.denom}&amount=2`);
  await readyQuote(page, 'curve');
  poolA = await graduate(coinA.denom);
  await expect(page.getByText(`Coin graduated — now trading on pool #${poolA}`)).toBeVisible({
    timeout: 45_000,
  });
  const q = await readyQuote(page, 'amm');
  await expect(page.getByTestId('route')).toContainText(`pool #${poolA}`);
  const before = await balance(bob.address, coinA.denom);
  await swapAndWait(page);
  expect((await balance(bob.address, coinA.denom)) - before).toBe(q.expectedOut);
});

test('swaps coin to coin through DEGEN in two hops', async ({ page }) => {
  const held = await balance(bob.address, coinA.denom);
  const amount = held / 4n / 1_000_000n; // whole tokens, a quarter of the bag
  expect(amount).toBeGreaterThan(0n);
  await open(page, `/?in=${coinA.denom}&out=${coinB.denom}&amount=${amount}`);
  const q = await readyQuote(page, 'amm');
  const route = page.getByTestId('route');
  await expect(route).toContainText(`pool #${poolA}`);
  await expect(route).toContainText(`pool #${poolB}`);
  const before = await balance(bob.address, coinB.denom);
  await swapAndWait(page);
  expect((await balance(bob.address, coinB.denom)) - before).toBe(q.expectedOut);
});

test('adds and removes liquidity on the graduation pool', async ({ page }) => {
  const wallet = await open(page, `/pool/${poolA}`);
  await expect(page.getByTestId('graduated-note')).toBeVisible();
  const lp = `amm/${poolA}`;
  // denom0 is the coin (t/... sorts before udegen): deposit 10 000 coins plus the paired DEGEN.
  const add = page.getByTestId('add-form');
  await add.getByLabel('Deposit').fill('10000');
  const preview = page.getByTestId('add-preview');
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('add-cta')).toHaveAttribute('data-state', 'add');
  const shares = BigInt((await preview.getAttribute('data-shares')) ?? '0');
  const lpBefore = await balance(bob.address, lp);
  await page.getByTestId('add-cta').click();
  await expect(page.getByTestId('position-shares')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => balance(bob.address, lp)).toBe(lpBefore + shares);
  expect(wallet.sent.at(-1)).toMatchObject({ memo: MEMO, code: 0 });

  await page.getByRole('tab', { name: 'Remove' }).click();
  await page.getByRole('button', { name: '50%' }).click();
  const rm = page.getByTestId('remove-preview');
  await expect(rm).toBeVisible();
  const burn = BigInt((await rm.getAttribute('data-shares')) ?? '0');
  const out0 = BigInt((await rm.getAttribute('data-amount0')) ?? '0');
  const coinBefore = await balance(bob.address, coinA.denom);
  const lpMid = await balance(bob.address, lp);
  await page.getByTestId('remove-cta').click();
  await expect.poll(() => balance(bob.address, lp), { timeout: 60_000 }).toBe(lpMid - burn);
  expect((await balance(bob.address, coinA.denom)) - coinBefore).toBe(out0);
});

test('creates a pool and refuses a coin still on its curve', async ({ page }) => {
  await open(page, '/create');
  const pick = async (side: 'create-a' | 'create-b', denom: string) => {
    await page.getByTestId(`${side}-token`).click();
    await page.getByPlaceholder('Symbol, name or token address').fill(denom.slice(2));
    await page.locator(`[data-denom="${denom}"]`).first().click();
  };

  // A coin on its curve cannot get a user pool (ErrDenomOnCurve).
  await pick('create-b', coinC.denom);
  await expect(page.getByTestId('create-on-curve')).toBeVisible();
  await expect(page.getByTestId('create-cta')).toHaveAttribute('data-state', 'on-curve');

  // Two graduated coins at the 1 % tier: free, so the pool can be created.
  await pick('create-a', coinA.denom);
  await pick('create-b', coinB.denom);
  await page.getByRole('radio', { name: '1.00%' }).click();
  await page.getByRole('textbox', { name: 'Token A' }).fill('1000');
  await page.getByRole('textbox', { name: 'Token B' }).fill('1000');
  await expect(page.getByTestId('initial-price')).toContainText('1 SWPA = 1.00 SWPB');
  await expect(page.getByTestId('create-cta')).toHaveAttribute('data-state', 'create');
  await page.getByTestId('create-cta').click();
  await page.waitForURL(/\/pool\/\d+$/, { timeout: 60_000 });
  await expect(page.getByTestId('pool-stats')).toBeVisible();
  await expect(page.getByTestId('reserve0')).toContainText('1,000');
});
