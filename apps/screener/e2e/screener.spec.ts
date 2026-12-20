/**
 * P12 e2e on localnet: the table fills from the indexer, a row opens the token page, an emoji
 * address filters the transactions by maker, the embed renders inside a third-party iframe, and
 * only the creator can edit the token profile.
 */
import { BRAND, ENDPOINTS } from '@degen/config';
import { toEmojiAddress } from '@degen/sdk/core';
import { expect, test } from '@playwright/test';
import { BASE } from './base';
import { ALICE, BOB, connectWallet, createCoin, installWallet, type Coin } from './fixtures';

const API = ENDPOINTS.local.api;

test.describe.configure({ mode: 'serial' });

let coin: Coin;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  coin = await createCoin(ALICE);
});

test('the new-pairs table fills with indexed tokens', async ({ page }) => {
  await page.goto('/new');
  const grid = page.getByRole('grid', { name: /new/i });
  await expect(grid).toBeVisible();
  await expect(grid.getByRole('row').filter({ hasText: coin.symbol })).toBeVisible();
  const count = Number(await grid.getAttribute('aria-rowcount'));
  expect(count).toBeGreaterThan(1);
});

test('a table row opens the token page', async ({ page }) => {
  await page.goto('/new');
  await page.getByRole('grid').getByRole('row').filter({ hasText: coin.symbol }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${coin.ta}`));
  await expect(page.getByRole('heading', { level: 1, name: coin.name })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Transactions' })).toBeVisible();
  await expect(page.getByText('Risk', { exact: false }).first()).toBeVisible();
});

test('an emoji address filters the transactions by maker', async ({ page }) => {
  await page.goto(`/t/${coin.ta}`);
  await page.getByRole('textbox', { name: 'Maker' }).fill(toEmojiAddress(ALICE.address));
  const clear = page.getByRole('button', { name: 'Show all makers' });
  await expect(clear).toBeVisible();
  const chip = clear.locator('xpath=..');
  await expect(chip).toContainText(ALICE.address.slice(0, 8));
  await expect(chip).toContainText(ALICE.address.slice(-4));
  await clear.click();
  await expect(page.getByRole('textbox', { name: 'Maker' })).toHaveValue('');
});

test('the embed renders inside a third-party iframe', async ({ page }) => {
  await page.setContent(
    `<!doctype html><title>host</title>` +
      `<iframe title="chart" src="${BASE}/embed/${coin.ta}?tf=1m&mode=price" width="640" height="360"></iframe>`,
  );
  const frame = page.frameLocator('iframe[title="chart"]');
  await expect(frame.getByText(`via ${BRAND.short} Screener`)).toBeVisible();
  await expect(frame.getByText(coin.symbol).first()).toBeVisible();
  await expect(frame.getByRole('img', { name: 'Price chart, 1m candles' })).toBeVisible();
});

test('the creator edits the profile; another address is rejected', async ({ browser }) => {
  const url = `https://example.com/e2e-${coin.symbol.toLowerCase()}`;

  // creator: connect, sign in from the editor, save one link
  const creatorCtx = await browser.newContext({ baseURL: BASE });
  const creator = await creatorCtx.newPage();
  await installWallet(creator, ALICE);
  await creator.goto(`/t/${coin.ta}`);
  await connectWallet(creator);
  await creator.getByRole('button', { name: 'Edit profile' }).first().click();
  const editor = creator.getByRole('dialog', { name: `Edit ${coin.symbol} profile` });
  await editor.getByRole('button', { name: 'Sign in to save' }).click();
  await editor.getByLabel('Link 1 label').fill('Site');
  await editor.getByLabel('Link 1 URL').fill(url);
  await editor.getByRole('button', { name: 'Save profile' }).click();
  await expect(editor).toBeHidden();
  const links = creator.getByRole('list', { name: 'Project links' });
  await expect(links.getByRole('link', { name: 'Site' })).toHaveAttribute('href', url);
  await creatorCtx.close();

  // another address: no edit control, and the API refuses its signed-in session
  const otherCtx = await browser.newContext({ baseURL: BASE });
  const other = await otherCtx.newPage();
  await installWallet(other, BOB);
  await other.goto(`/t/${coin.ta}`);
  await connectWallet(other);
  await expect(other.getByRole('list', { name: 'Project links' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Edit profile' })).toHaveCount(0);
  await other.getByRole('button', { name: /^Wallet / }).click();
  await other.getByRole('menuitem', { name: 'Sign in to sync watchlist' }).click();
  await expect(other.getByText('Signed in. Watchlist syncs now.')).toBeVisible();
  const res = await other.request.put(`${API}/v1/tokens/${coin.ta}/profile`, {
    headers: { origin: BASE },
    data: { banner: null, links: [{ label: 'Mine', url: 'https://example.com/other' }] },
  });
  expect(res.status()).toBe(403);
  const profile = await (await other.request.get(`${API}/v1/tokens/${coin.ta}/profile`)).json();
  expect(profile.links).toEqual([{ label: 'Site', url }]);
  await otherCtx.close();
});
