/**
 * The full Pump cycle on the localnet (P11 §6 E2E):
 * deploy with a first buy → 2 other accounts buy → a sell → buy to graduation → the panel switches
 * to Swap → a comment with an image → the creator claims fees.
 */
import { DENOM } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { installKeplr, loadMnemonics, signerFor, type TestAccount } from './keplr';

test.describe.configure({ mode: 'serial' });

const mnemonics = loadMnemonics();
const SYMBOL = `E2E${Date.now().toString(36).slice(-5).toUpperCase()}`;
const contexts: BrowserContext[] = [];

async function openAs(browser: Browser, account: TestAccount, path: string): Promise<Page> {
  const context = await browser.newContext();
  contexts.push(context);
  await installKeplr(context, signerFor(account, mnemonics));
  const page = await context.newPage();
  await page.goto(path);
  await page.getByRole('button', { name: 'Connect', exact: true }).first().click();
  await page.getByRole('button', { name: 'Connect Keplr' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  return page;
}

/** A small PNG drawn in the page (no binary fixture in the repo). */
async function pngFile(page: Page, color: string) {
  const dataUrl = await page.evaluate(
    ({ c, mark }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = mark;
      ctx.fillRect(140, 100, 40, 40);
      return canvas.toDataURL('image/png');
    },
    { c: color, mark: COLORS.bone },
  );
  return {
    name: 'e2e.png',
    mimeType: 'image/png',
    buffer: Buffer.from(dataUrl.split(',')[1] ?? '', 'base64'),
  };
}

/** Runs `action` and waits for a new success toast (its Scan link names the tx hash). */
async function txConfirmed(page: Page, action: () => Promise<void>) {
  const ok = page.locator('.dg-toast--success .dg-toast__action');
  const failed = page.locator('.dg-toast--error');
  const seen = new Set(await ok.allTextContents());
  const failedBefore = await failed.count();
  await action();
  await expect
    .poll(
      async () => {
        if ((await failed.count()) > failedBefore) {
          throw new Error(`tx failed: ${(await failed.last().textContent()) ?? ''}`);
        }
        return (await ok.allTextContents()).some((t) => !seen.has(t));
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

async function trade(page: Page, side: 'buy' | 'sell', amount: { display?: string; pct?: string }) {
  const panel = page.getByRole('complementary', { name: 'Trade and details' });
  await panel.getByRole('tab', { name: side === 'buy' ? 'Buy' : 'Sell' }).click();
  if (amount.display) {
    await panel.getByLabel(side === 'buy' ? 'You pay' : 'You sell').fill(amount.display);
  } else if (amount.pct) {
    await panel.getByRole('button', { name: `${amount.pct}%`, exact: true }).click();
  }
  const impact = panel.getByLabel('I accept the price impact');
  const cta = panel.getByRole('button', {
    name: `${side === 'buy' ? 'Buy' : 'Sell'} ${SYMBOL}`,
    exact: true,
  });
  await expect(cta.or(impact)).toBeVisible();
  if (await impact.isVisible()) await impact.check();
  await expect(cta).toBeEnabled();
  await txConfirmed(page, () => cta.click());
}

let ta = '';
let alice: Page;

test.afterAll(async () => {
  await Promise.all(contexts.map((c) => c.close()));
});

test('deploys a coin with a first buy and the vanity address', async ({ browser }) => {
  alice = await openAs(browser, 'ALICE', '/create');
  await expect(alice.getByText('ADDRESS FORGED')).toBeVisible({ timeout: 30_000 });

  await alice.locator('input[type="file"]').setInputFiles(await pngFile(alice, COLORS['mud-800']));
  await alice.getByRole('button', { name: 'Use image' }).click();
  await expect(alice.getByText('Image uploaded.')).toBeVisible();

  await alice.getByRole('textbox', { name: 'Name', exact: true }).fill('E2E Trench Coin');
  await alice.getByRole('textbox', { name: 'Ticker', exact: true }).fill(SYMBOL.toLowerCase());
  await expect(alice.getByRole('textbox', { name: 'Ticker', exact: true })).toHaveValue(SYMBOL);
  await alice
    .getByRole('textbox', { name: 'Description', exact: true })
    .fill('Deployed by the Pump E2E suite. Testnet coin.');
  await alice.getByRole('textbox', { name: 'Amount', exact: true }).fill('100');
  await expect(alice.getByText(/You get/)).toBeVisible();

  await txConfirmed(alice, () => alice.getByRole('button', { name: 'Deploy coin' }).click());
  await alice.waitForURL(/\/t\/maw1[0-9a-z]+\?deployed=1/, { timeout: 60_000 });
  ta = new URL(alice.url()).pathname.split('/').pop() ?? '';
  expect(ta).toMatch(/dgn$/);
  await expect(alice.getByText('DEPLOYED', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(alice.getByRole('link', { name: 'Share on X' })).toHaveAttribute(
    'href',
    /^https:\/\/x\.com\/intent\/post\?/,
  );
});

test('two other accounts buy, one sells', async ({ browser }) => {
  const bob = await openAs(browser, 'BOB', `/t/${ta}`);
  await trade(bob, 'buy', { display: '50' });
  const faucet = await openAs(browser, 'FAUCET', `/t/${ta}`);
  await trade(faucet, 'buy', { display: '200' });
  await trade(bob, 'sell', { pct: '50' });
  await bob.getByRole('tab', { name: 'Trades' }).click();
  await expect(bob.getByText(SYMBOL).first()).toBeVisible();
});

test('buying to graduation switches the panel to Swap', async ({ browser }) => {
  const whale = await openAs(browser, 'TREASURY_OP', `/t/${ta}`);
  await trade(whale, 'buy', { display: '9000' });
  await expect(whale.getByRole('link', { name: 'Trade on Swap' })).toBeVisible({ timeout: 60_000 });
  await expect(whale.getByRole('link', { name: 'Open in Terminal' })).toBeVisible();
  // The creator's open page follows the chain without a reload.
  await expect(alice.getByRole('link', { name: 'Trade on Swap' })).toBeVisible({ timeout: 60_000 });
});

test('the creator comments with an image', async () => {
  await alice.getByRole('tab', { name: /Thread/ }).click();
  await alice.locator('input[type="file"]').setInputFiles(await pngFile(alice, COLORS.chem));
  await expect(alice.getByRole('img', { name: 'Attached' })).toBeVisible();
  await alice.getByLabel('Add to the thread').fill('Graduated in the E2E run.');
  await alice.getByRole('button', { name: 'Post', exact: true }).click();
  const comment = alice.getByRole('article', { name: /Comment by/ }).first();
  await expect(comment.getByText('Graduated in the E2E run.')).toBeVisible();
  await expect(comment.getByRole('img', { name: 'Image attached to the comment' })).toBeVisible();
  await expect(comment.getByText('DEV')).toBeVisible();
});

test('the creator claims creator fees', async () => {
  const card = alice.locator('section', {
    has: alice.getByRole('heading', { name: 'Creator fees' }),
  });
  const claim = card.getByRole('button', { name: 'Claim', exact: true });
  await expect(claim).toBeEnabled({ timeout: 30_000 });
  await txConfirmed(alice, () => claim.click());
  await expect(card.getByRole('button', { name: 'Nothing to claim yet' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(card.getByText(`${DENOM.display} accrued`)).toHaveText(`0 ${DENOM.display} accrued`);
});
