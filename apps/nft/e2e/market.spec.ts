/**
 * The full Market cycle on the localnet (P15 §6 E2E):
 * the creator launches a 20-item drop (allowlist phase + public phase, reveal later) → an
 * allowlisted wallet mints 2 while another is refused → public mint → reveal → list 5 → sweep 3
 * → collection offer → acceptance → the creator withdraws proceeds.
 */
import { BECH32, DENOM } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { installKeplr, loadMnemonics, signerFor, type TestAccount } from './keplr';

test.describe.configure({ mode: 'serial' });

const mnemonics = loadMnemonics();
const tag = Date.now().toString(36).slice(-4).toUpperCase();
const NAME = `Trench Crates ${tag}`;
const SYMBOL = `TC${tag}`;
const SUPPLY = 20;
const contexts: BrowserContext[] = [];
const pages = new Map<TestAccount, Page>();
let collection = '';

async function openAs(browser: Browser, account: TestAccount, path: string): Promise<Page> {
  const existing = pages.get(account);
  if (existing) {
    await existing.goto(path);
    return existing;
  }
  // UTC: the phase inputs are datetime-local, filled from UTC times below
  const context = await browser.newContext({ timezoneId: 'UTC' });
  contexts.push(context);
  await installKeplr(context, signerFor(account, mnemonics));
  const page = await context.newPage();
  await page.goto(path);
  await page.getByRole('button', { name: 'Connect', exact: true }).first().click();
  await page.getByRole('button', { name: 'Connect Keplr' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  pages.set(account, page);
  return page;
}

const addressOf = (account: TestAccount) => signerFor(account, mnemonics).address;
/** The lot label of an item id, as the app prints it. */
const lotLabel = (id: number) => `LOT #${String(id).padStart(4, '0')}`;

/** Small PNGs drawn in the page (no binary fixtures in the repo). */
async function pngs(page: Page, names: string[]) {
  const palette = [COLORS.olive, COLORS.khaki, COLORS.chem, COLORS.up, COLORS.wait, COLORS.down];
  const urls = await page.evaluate(
    ({ count, palette, mark }) =>
      Array.from({ length: count }, (_, i) => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        ctx.fillStyle = palette[i % palette.length] ?? mark;
        ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = mark;
        ctx.fillRect(32 + ((i * 9) % 160), 96, 64, 64);
        return canvas.toDataURL('image/png');
      }),
    { count: names.length, palette, mark: COLORS.bone },
  );
  return names.map((name, i) => ({
    name,
    mimeType: 'image/png',
    buffer: Buffer.from(urls[i]?.split(',')[1] ?? '', 'base64'),
  }));
}

/** Sets an input's value the way a user edit does (React listens to the native `input` event). */
async function setValue(input: Locator, value: string) {
  await input.evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

const utcInput = (ms: number) => new Date(ms).toISOString().slice(0, 16);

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
        return (await ok.allTextContents()).some((t) => !seen.has(t) && /in Scan/.test(t));
      },
      { timeout: 90_000 },
    )
    .toBe(true);
}

/** Polls `read` after reloads until it is true (the indexer follows the chain within blocks). */
async function eventually(page: Page, read: () => Promise<boolean>, timeout = 60_000) {
  await expect
    .poll(
      async () => {
        if (await read()) return true;
        await page.reload();
        return false;
      },
      { timeout, intervals: [2_000, 3_000, 5_000] },
    )
    .toBe(true);
}

let allowlistStart = 0;
let publicStart = 0;

test.afterAll(async () => {
  for (const c of contexts) await c.close();
});

test('the creator launches a 20-item drop with an allowlist phase', async ({ browser }) => {
  const page = await openAs(browser, 'ALICE', '/create');

  // 1 Collection
  await page.getByLabel('Name', { exact: true }).fill(NAME);
  await page.getByLabel('Symbol').fill(SYMBOL);
  await page.getByLabel('Description').fill('E2E drop: twenty crates from the trench.');
  const [avatar] = await pngs(page, ['avatar.png']);
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(avatar ?? []);
  await page.getByLabel('Royalty', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Next' }).click();

  // 2 Assets: traits from the file names
  const colors = ['Olive', 'Khaki', 'Chem', 'Up', 'Wait', 'Down'];
  const files = await pngs(
    page,
    Array.from(
      { length: SUPPLY },
      (_, i) =>
        `${String(i + 1).padStart(3, '0')}_Color=${colors[i % colors.length]}_Crate=${
          i % 4 === 0 ? 'Gold' : 'Wood'
        }.png`,
    ),
  );
  await page.locator('input[type=file][multiple]').setInputFiles(files);
  await expect(page.getByText(`[ ${SUPPLY} ITEMS · 2 TRAIT TYPES ]`)).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();

  // 3 Phases: Allowlist (BOB, 1 DEGEN, 2 per wallet) for 2 minutes, then Public (2 DEGEN, 5)
  allowlistStart = Math.ceil((Date.now() + 150_000) / 60_000) * 60_000;
  publicStart = allowlistStart + 120_000;
  const phase = (i: number) => page.locator('fieldset').nth(i);
  await setValue(phase(0).getByLabel('Start'), utcInput(allowlistStart));
  await phase(0).getByLabel('Price').fill('1');
  await phase(0).getByLabel('Allowlist (optional)').fill(addressOf('BOB'));
  await expect(phase(0).getByText(/1 addresses · root /)).toBeVisible();
  await page.getByRole('button', { name: 'Add phase' }).click();
  await setValue(phase(0).getByLabel('End', { exact: true }), utcInput(publicStart));
  await setValue(phase(1).getByLabel('Start'), utcInput(publicStart));
  await phase(1).getByLabel('Price').fill('2');
  await expect(phase(1).getByLabel('Name')).toHaveValue('Public');
  await expect(phase(1).getByLabel('Per wallet limit')).toHaveValue('5');
  await page.getByRole('button', { name: 'Next' }).click();

  // 4 Reveal later with a placeholder
  await page.getByRole('radio', { name: 'Reveal later' }).click();
  const [placeholder] = await pngs(page, ['placeholder.png']);
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(placeholder ?? []);
  await page.getByRole('button', { name: 'Next' }).click();

  // 5 Deploy: session, uploads, metadata and allowlist, then MsgCreateCollection
  await txConfirmed(page, () => page.getByRole('button', { name: 'Deploy collection' }).click());
  await page.waitForURL(/\/drops\/[a-z0-9]+\?deployed=1$/, { timeout: 60_000 });
  collection = new URL(page.url()).pathname.split('/').pop() ?? '';
  expect(collection.startsWith(`${BECH32.prefix}1`)).toBe(true);
  await expect(page.getByText('Deployed')).toBeVisible();
  await expect(page.getByText('UNREVEALED').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Mint phases' })).toContainText('Allowlist');
});

test('the allowlisted wallet mints 2, others are refused until the public phase', async ({
  browser,
}) => {
  const bob = await openAs(browser, 'BOB', `/drops/${collection}`);
  const faucet = await openAs(browser, 'FAUCET', `/drops/${collection}`);
  const wait = allowlistStart - Date.now() + 20_000;
  await expect(bob.getByRole('button', { name: 'Mint × 1' })).toBeVisible({
    timeout: Math.max(wait, 30_000),
  });

  await expect(faucet.getByRole('button', { name: 'Not on allowlist for Allowlist' })).toBeDisabled(
    {
      timeout: 30_000,
    },
  );

  await bob.getByRole('button', { name: 'More' }).click();
  await txConfirmed(bob, () => bob.getByRole('button', { name: 'Mint × 2' }).click());
  await expect(bob.getByText(`Minted ${lotLabel(1)}, ${lotLabel(2)}`)).toBeVisible();
  await expect(bob.getByRole('button', { name: 'Mint limit reached' })).toBeDisabled();

  // public phase: 5 for FAUCET
  await expect(faucet.getByRole('button', { name: 'Mint × 1' })).toBeVisible({
    timeout: Math.max(publicStart - Date.now() + 20_000, 30_000),
  });
  for (let i = 0; i < 4; i++) await faucet.getByRole('button', { name: 'More' }).click();
  await txConfirmed(faucet, () => faucet.getByRole('button', { name: 'Mint × 5' }).click());
  await expect(
    faucet.getByText(`Minted ${[3, 4, 5, 6, 7].map(lotLabel).join(', ')}`),
  ).toBeVisible();
});

test('the creator reveals the art', async ({ browser }) => {
  const alice = await openAs(browser, 'ALICE', `/c/${collection}`);
  await alice.getByRole('button', { name: 'Creator tools' }).click();
  const base = alice.getByLabel('Metadata folder (base URI)');
  await expect(base).toHaveValue(/\/collections\/[0-9a-f]+\/$/);
  await txConfirmed(alice, () =>
    alice.getByRole('button', { name: 'Reveal', exact: true }).click(),
  );

  // the indexer reads the final metadata: names and traits of the art
  await alice.goto(`/c/${collection}/1`);
  await eventually(alice, async () => (await alice.getByText(`${NAME} #1`).count()) > 0, 90_000);
  await expect(alice.getByText('Gold').first()).toBeVisible();
});

test('a holder lists 5 in one tx and another wallet sweeps 3 atomically', async ({ browser }) => {
  const faucet = await openAs(browser, 'FAUCET', `/u/${addressOf('FAUCET')}`);
  const section = faucet.getByRole('region', { name: NAME });
  await eventually(faucet, async () => (await section.getByRole('checkbox').count()) === 5);
  for (const box of await section.getByRole('checkbox').all()) await box.check();
  await faucet.getByRole('button', { name: 'List 5 selected' }).click();
  const dialog = faucet.getByRole('dialog', { name: 'List 5 NFTs' });
  await dialog.getByLabel('Price for each').fill('3');
  await txConfirmed(faucet, () => dialog.getByRole('button', { name: 'List 5' }).click());

  const bob = await openAs(browser, 'BOB', `/c/${collection}`);
  const sweep = bob.getByRole('slider', { name: 'Number of cheapest listings to sweep' });
  await eventually(bob, async () => (await sweep.count()) > 0 && (await sweep.isEnabled()));
  await setValue(sweep, '3');
  await expect(bob.getByText(/3 cheapest/)).toBeVisible();
  await bob.getByRole('button', { name: 'Review cart' }).click();
  const buy = bob.getByRole('button', { name: `Buy 3 for 9 ${DENOM.display}` });
  await txConfirmed(bob, () => buy.click());
  await expect(bob.getByText('Bought 3 NFTs')).toBeVisible();
});

test('a collection offer is accepted from a listed item', async ({ browser }) => {
  const op = await openAs(browser, 'TREASURY_OP', `/c/${collection}?tab=offers`);
  await op.getByRole('button', { name: 'Make collection offer' }).click();
  const dialog = op.getByRole('dialog', { name: 'Make collection offer' });
  await dialog.getByLabel('Price per item').fill('2.5');
  await dialog.getByLabel('Quantity').fill('1');
  await expect(dialog).toContainText('goes into escrow now');
  await txConfirmed(op, () => dialog.getByRole('button', { name: 'Make offer' }).click());

  const faucet = await openAs(browser, 'FAUCET', `/c/${collection}?tab=offers`);
  const accept = faucet.getByRole('button', { name: 'Accept' });
  await eventually(faucet, async () => (await accept.count()) > 0);
  await accept.first().click();
  const sell = faucet.getByRole('dialog', { name: 'Accept offer' });
  await sell.getByRole('list', { name: 'Your items' }).getByRole('button').first().click();
  await expect(sell.getByText('Accepting removes that listing.')).toBeVisible();
  await txConfirmed(faucet, () => sell.getByRole('button', { name: /^Sell LOT #/ }).click());
});

test('the creator withdraws mint proceeds', async ({ browser }) => {
  const alice = await openAs(browser, 'ALICE', `/c/${collection}`);
  await alice.getByRole('button', { name: 'Creator tools' }).click();
  const withdraw = alice.getByRole('button', { name: 'Withdraw proceeds' });
  await eventually(alice, async () => {
    if ((await withdraw.count()) > 0) return true;
    const tools = alice.getByRole('button', { name: 'Creator tools' });
    if ((await tools.count()) > 0) await tools.click();
    return (await withdraw.count()) > 0;
  });
  await txConfirmed(alice, () => withdraw.click());
  await expect(alice.getByRole('button', { name: 'Nothing to withdraw' })).toBeVisible({
    timeout: 30_000,
  });
});
