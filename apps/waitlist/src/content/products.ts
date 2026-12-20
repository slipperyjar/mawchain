/**
 * The ecosystem as the pre-launch site describes it (00-overview §2, 04-roadmap §2). Nothing here
 * links to an app: before launch the subdomains do not answer yet, so each product shows its host
 * as text plus the roadmap phase it ships in, never a dead link. Only the roadmap names the testnet
 * (`PHASE_LABEL`); product copy says "phase 01 / 02" (`PHASE_SHORT`).
 */
import { APP_URLS, BRAND, type AppName } from '@degen/config';
import { INSIGNIA } from '@degen/ui/insignia';
import { COIN, NAME_TLD, PREFIX, TA_SUFFIX } from './chain.ts';

export type Phase = 'α' | 'β';

/** Phase titles on the roadmap (plan.ts). */
export const PHASE_LABEL: Record<Phase, string> = {
  α: 'Public testnet α',
  β: 'Testnet β',
};

/** The same phases outside the roadmap, by their roadmap code (plan.ts; a test keeps them equal). */
export const PHASE_SHORT: Record<Phase, string> = {
  α: 'Phase 06',
  β: 'Phase 07',
};

export type ProductGroup = 'hold' | 'trade' | 'launch' | 'see';

export const GROUP_LABEL: Record<ProductGroup, string> = {
  hold: 'Hold and move',
  trade: 'Trade',
  launch: 'Launch',
  see: 'See everything',
};

export interface Product {
  app: Exclude<AppName, 'waitlist'>;
  /** product name: brand short name + patch label, e.g. "Degen Swap" */
  name: string;
  /** what the patch depicts (03 §4) */
  patch: string;
  group: ProductGroup;
  phase: Phase;
  /** one line, ≤ 12 words */
  line: string;
  /** three field-manual facts */
  facts: [string, string, string];
  /** public host, e.g. swap.degen.example */
  host: string;
}

const host = (app: AppName) => new URL(APP_URLS.testnet[app]).host;

const item = (
  app: Product['app'],
  group: ProductGroup,
  phase: Phase,
  line: string,
  facts: Product['facts'],
): Product => ({
  app,
  name: `${BRAND.short} ${INSIGNIA[app].label}`,
  patch: INSIGNIA[app].depicts,
  group,
  phase,
  line,
  facts,
  host: host(app),
});

/** In the order the ecosystem page walks through them. */
export const PRODUCTS: Product[] = [
  item('wallet', 'hold', 'α', 'Your keys, your address. Browser extension and web.', [
    `Native ${PREFIX}… addresses from your own seed phrase.`,
    'Keys are encrypted on your device and never leave it.',
    'Every signature shows exactly what you approve.',
  ]),
  item('faucet', 'hold', 'α', `Gas money in ${COIN} to get you moving.`, [
    'One claim per X account and per address every 24 h.',
    'A captcha and per-IP limits keep bots out.',
    'Faucet coins have no value. Nothing to sell.',
  ]),
  item('names', 'hold', 'β', `Readable ${NAME_TLD} names instead of long addresses.`, [
    `Send to anon${NAME_TLD} instead of ${PREFIX}qx8k…k9p4.`,
    'Records for X, Telegram and a website.',
    'Use any NFT you hold as the avatar.',
  ]),
  item('bridge', 'hold', 'β', 'Assets in from Solana devnet and Base Sepolia.', [
    'Federated attesters sign every transfer.',
    'Rolling limits and a pause switch.',
    'Devnet assets only: no mainnet funds, no mainnet promises.',
  ]),
  item('swap', 'trade', 'α', 'Pools for any pair, routed in up to three hops.', [
    'Constant-product pools with three fee tiers.',
    'Rounding always favors the pool.',
    'Slippage and route shown before you sign.',
  ]),
  item('trade', 'trade', 'β', 'A terminal for fast hands: Pulse, one-tap trades, PnL.', [
    'Pulse columns: new, near graduation, graduated.',
    'Trading wallets held in your browser.',
    'Positions and PnL in one table.',
  ]),
  item('screener', 'trade', 'α', 'Every pair, trend and risk flag in one table.', [
    'Paid boosts never touch trending.',
    'Risk panel: creator share, top 10, snipers, bundles.',
    'Embeddable charts for any coin.',
  ]),
  item('pump', 'launch', 'α', 'Launch a coin on a bonding curve in one transaction.', [
    `A Token Address ending in …${TA_SUFFIX ?? ''}, ground in your browser.`,
    'Sells out, then graduates into a pool in the same block.',
    'Creators earn 30% of curve fees.',
  ]),
  item('nft', 'launch', 'β', 'Mint drops, list, sweep and make offers on NFTs.', [
    'Mint phases, allowlists and reveal.',
    'Sweep up to 20 items in one transaction.',
    'Royalties enforced by the chain.',
  ]),
  item('scan', 'see', 'α', 'Every block, transaction, coin and name, decoded.', [
    'Human-readable messages, not raw JSON.',
    'Token pages with curve progress and holders.',
    'Validator set and uptime.',
  ]),
  item('hub', 'see', 'α', 'Network home: live stats, status and getting started.', [
    'Live blocks and network status.',
    'Add the network to your wallet in one tap.',
    'Brand kit for anyone building on top.',
  ]),
  item('quests', 'see', 'β', 'Missions that walk you through every app.', [
    'A mission for every app on the network.',
    'Streaks for coming back each day.',
    'Nothing here has a promised value.',
  ]),
  item('docs', 'see', 'α', 'Guides for users and builders.', [
    'Guides for every app.',
    'SDK, REST and WebSocket references.',
    'Chain spec: modules, messages, events.',
  ]),
];

export const PRODUCT_GROUPS: ProductGroup[] = ['hold', 'trade', 'launch', 'see'];

/** The loop the ecosystem page draws: one coin through every app. */
export const LOOP: Array<{ app: Product['app']; verb: string }> = [
  { app: 'faucet', verb: 'Drip' },
  { app: 'pump', verb: 'Launch' },
  { app: 'trade', verb: 'Snipe' },
  { app: 'swap', verb: 'Swap' },
  { app: 'screener', verb: 'Track' },
  { app: 'scan', verb: 'Verify' },
];
