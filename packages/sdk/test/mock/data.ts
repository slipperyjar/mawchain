/**
 * MOCK dataset and market simulation behind the mock Indexer API (P05, until P06 is ready).
 *
 * Everything is typed with @degen/types, so a DTO change in 02 breaks this file at compile time.
 * Prices, curve states and pool reserves come from the SDK's chain math (math.curve, math.amm), so
 * numbers stay consistent across endpoints: a trade moves the curve, the candles, the holders and
 * the portfolio of its trader. The dataset is deterministic for a given seed.
 */
import type {
  Activity,
  ActivityKind,
  Address,
  AppId,
  BlockSummary,
  Candle,
  Comment,
  CurveState as CurveDto,
  Holder,
  MintPhase,
  NameRecord,
  NetworkStatus,
  NftActivity,
  NftCollection,
  NftItem,
  Offer,
  Listing,
  Pool,
  Portfolio,
  Position,
  Profile,
  PulseColumn,
  PulseUpdate,
  TerminalSettings,
  Timeframe,
  Token,
  TokenAddress,
  TokenProfile,
  TokenStats,
  TokenWithStats,
  TopTrader,
  TrackedWallet,
  Trade,
  TxSummary,
  UnixMs,
  ValidatorInfo,
  Window,
  WsChannel,
} from '@degen/types';
import { BRAND, CHAIN, DENOM } from '@degen/config';
import { sha256 } from '@noble/hashes/sha2.js';
import { toBech32, toValoper } from '../../src/address.ts';
import {
  baseToDec,
  compareDec,
  fromScaled,
  ratioToDec,
  toScaled,
} from '../../src/amount/decimal.ts';
import { toHex, utf8Encode } from '../../src/bytes.ts';
import { amm, curve } from '../../src/math/index.ts';
import type { CurveStateOut } from '../../src/math/curve.ts';
import { denomFromTA, deriveTA, lpDenom } from '../../src/ta.ts';

export const MOCK_TOKEN_DECIMALS = 6;
export const CURVE = curve.DEFAULT_CURVE_PARAMS;
export const GRADUATION_FEE_BPS = 30;
export const AMM_PROTOCOL_SHARE_BPS = 2000;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const WINDOWS: Record<Window, number> = { m5: 300_000, h1: HOUR, h6: 6 * HOUR, h24: DAY };
export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1s': 1_000,
  '15s': 15_000,
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': HOUR,
  '4h': 4 * HOUR,
  '1d': DAY,
};
const SUB_MINUTE_HISTORY_MS = 30 * 60_000;
const MAX_CANDLES = 1500;
const STRETCH_BPS = 6000;
const NEW_MAX_AGE_MS = HOUR;

/** Small deterministic PRNG (mulberry32). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(items: readonly T[]): T {
    const v = items[Math.floor(this.next() * items.length)];
    if (v === undefined) throw new Error('pick from an empty list');
    return v;
  }
  /** Random BigInt in [min, max]. */
  big(min: bigint, max: bigint): bigint {
    const span = max - min + 1n;
    const r = BigInt(Math.floor(this.next() * 2 ** 48)) * BigInt(Math.floor(this.next() * 2 ** 48));
    return min + (r % span);
  }
}

const h = (label: string) => sha256(utf8Encode(`degen-mock:${label}`));
export const mockAccount = (i: number): Address => toBech32(h(`account-${i}`).slice(0, 20));
export const mockTxHash = (n: number): string => toHex(h(`tx-${n}`)).toUpperCase();
const MODULE_LAUNCHPAD = toBech32(h('module-launchpad').slice(0, 20));
const MODULE_AMM = toBech32(h('module-amm').slice(0, 20));
const BURN = toBech32(h('burn').slice(0, 20));

const SYMBOLS = [
  'PEPE',
  'WOJAK',
  'BONK',
  'MOON',
  'GIGA',
  'CHAD',
  'FROG',
  'DOGE2',
  'SHIB2',
  'TRENCH',
  'MUD',
  'OPS',
  'CHEM',
  'LIGHT',
  'BUNK',
  'GRUNT',
  'SARGE',
  'RECON',
  'FLARE',
  'RATION',
  'MEME',
  'APE',
  'BULL',
  'BEAR',
  'PUMP',
  'DUMP',
  'GM',
  'GN',
  'WAGMI',
  'NGMI',
];
const NAMES = ['anon', 'gm', 'wagmi', 'trencher', 'sarge', 'recon', 'chemlight', 'grunt'];
const APPS: AppId[] = ['pump', 'trade', 'swap', 'trade', 'trade', 'pump', 'bot'];

export interface MockToken {
  token: Token;
  curve: CurveStateOut | null;
  complete: boolean;
  graduatedAt: UnixMs | null;
  poolId: number | null;
  creatorFees: bigint;
  trades: Trade[];
  balances: Map<Address, bigint>;
  /** per trader: bought/sold quote (udegen) and cost basis for PnL */
  ledger: Map<
    Address,
    {
      boughtQ: bigint;
      soldQ: bigint;
      costQ: bigint;
      realizedQ: bigint;
      trades: number;
      first: UnixMs;
      last: UnixMs;
    }
  >;
  athPrice: string;
  profile: TokenProfile | null;
}

export interface MockCollection {
  collection: NftCollection;
  items: NftItem[];
  activity: NftActivity[];
  offers: Offer[];
}

export interface MockEvent {
  ch: WsChannel;
  data: unknown;
}

export interface MockUserState {
  watchlist: TokenAddress[];
  settings: TerminalSettings;
  tracked: TrackedWallet[];
  profile: { displayName: string | null; bio: string | null; avatar: string | null };
}

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  presets: { buy: ['10', '50', '100', '500'], sell: ['25', '50', '100'] },
  slippageBps: 500,
  pulseFilters: {},
  hotkeys: true,
  sound: false,
};

export interface MockDataOptions {
  seed?: number;
  now?: () => number;
  tokens?: number;
  accounts?: number;
}

function sumDec(values: string[]): string {
  return fromScaled(
    values.reduce((a, v) => a + toScaled(v, 18), 0n),
    18,
  );
}
const q = (udegen: bigint): string => baseToDec(udegen, DENOM.exponent);
const pct = (part: bigint, whole: bigint): string =>
  whole === 0n ? '0' : ratioToDec(part * 100n, whole, 4);
function tradePrice(quote: bigint, tokens: bigint): string {
  return tokens === 0n
    ? '0'
    : ratioToDec(
        quote * 10n ** BigInt(MOCK_TOKEN_DECIMALS),
        tokens * 10n ** BigInt(DENOM.exponent),
      );
}
function paginate<T>(
  items: T[],
  cursor: string | null | undefined,
  limit: number,
): { items: T[]; next: string | null } {
  const offset = cursor
    ? Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8').replace(/^o:/, ''), 10) || 0
    : 0;
  const page = items.slice(offset, offset + limit);
  const end = offset + page.length;
  return {
    items: page,
    next: end < items.length ? Buffer.from(`o:${end}`).toString('base64url') : null,
  };
}
export { paginate };

/** The whole mock world: accounts, tokens with curves and pools, NFTs, names, blocks. */
export class MockChain {
  readonly now: () => number;
  readonly rng: Rng;
  readonly accounts: Address[];
  height = 1;
  private txCounter = 0;
  readonly tokens = new Map<TokenAddress, MockToken>();
  readonly order: TokenAddress[] = [];
  readonly pools = new Map<number, Pool>();
  readonly collections = new Map<string, MockCollection>();
  readonly names = new Map<string, NameRecord>();
  readonly blocks: Array<BlockSummary & { txs: TxSummary[] }> = [];
  readonly txs = new Map<string, TxSummary & { events: unknown[]; rawLog: string }>();
  readonly activity = new Map<Address, Activity[]>();
  readonly native = new Map<Address, bigint>();
  readonly comments: Comment[] = [];
  readonly likes = new Map<string, Set<Address>>();
  readonly users = new Map<Address, MockUserState>();
  readonly validators: ValidatorInfo[];
  private pendingTxs: TxSummary[] = [];
  private nextPoolId = 1;
  private commentCounter = 0;

  constructor(opts: MockDataOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.rng = new Rng(opts.seed ?? 42);
    this.accounts = Array.from({ length: opts.accounts ?? 24 }, (_, i) => mockAccount(i));
    for (const a of this.accounts)
      this.native.set(a, this.rng.big(5_000n, 250_000n) * 10n ** BigInt(DENOM.exponent));
    this.validators = [0, 1, 2].map((i) => ({
      operator: toValoper(this.accounts[i] as Address),
      moniker: ['trench-ops-1', 'mudlark', 'chemlight-node'][i] as string,
      votingPower: String((3 - i) * 1_000_000),
      commissionBps: [500, 1000, 700][i] as number,
      uptimePct: ['100', '99.97', '99.5'][i] as string,
      jailed: false,
      status: 'bonded' as const,
      website: null,
    }));
    this.seedNames();
    const count = opts.tokens ?? 30;
    const start = this.now() - 20 * HOUR;
    for (let i = 0; i < count; i++)
      this.seedToken(i, start + Math.floor(((i + 1) * 20 * HOUR) / (count + 1)));
    this.seedPoolBetweenGraduated();
    this.seedCollections();
    this.seedComments();
    this.sealBlock(this.now());
  }

  // ---------------------------------------------------------------- seed

  private seedNames(): void {
    const t = this.now();
    NAMES.forEach((name, i) => {
      const owner = this.accounts[i] as Address;
      const expired = name === 'grunt';
      this.names.set(name, {
        name,
        owner,
        expiresAt: expired ? t - 3 * DAY : t + (30 + i * 30) * DAY,
        inGrace: expired,
        primaryFor: expired ? null : owner,
        records:
          i % 2 === 0
            ? { x: `@${name}`, website: `https://${name}.example` }
            : { text: `${name} in the trenches` },
      });
    });
  }

  nameOf(address: Address): string | null {
    for (const r of this.names.values()) if (r.primaryFor === address && !r.inGrace) return r.name;
    return null;
  }

  private seedToken(i: number, createdAt: UnixMs): void {
    const creator = this.accounts[i % this.accounts.length] as Address;
    const salt = toHex(h(`salt-${i}`));
    const ta = deriveTA(creator, salt);
    const symbol = SYMBOLS[i % SYMBOLS.length] as string;
    const token: Token = {
      ta,
      denom: denomFromTA(ta),
      symbol,
      name: `${symbol.charAt(0)}${symbol.slice(1).toLowerCase()} Token`,
      decimals: MOCK_TOKEN_DECIMALS,
      image: `https://media.${BRAND.domain}/${toHex(h(`img-${i}`))}.webp`,
      imageSha256: toHex(h(`img-${i}`)),
      description: i % 3 === 0 ? null : `${symbol} is a mock testnet coin. Tokens have no value.`,
      socials:
        i % 2 === 0
          ? {
              x: `https://x.com/${symbol.toLowerCase()}`,
              website: `https://${symbol.toLowerCase()}.example`,
            }
          : {},
      creator,
      creatorName: this.nameOf(creator),
      origin: 'launchpad',
      originChain: null,
      originAddress: null,
      totalSupply: String(CURVE.totalSupply),
      createdAt,
      createdHeight: this.height,
      status: 'curve',
      hidden: false,
      verified: i % 7 === 0,
    };
    const mt: MockToken = {
      token,
      curve: curve.newCurveState(CURVE),
      complete: false,
      graduatedAt: null,
      poolId: null,
      creatorFees: 0n,
      trades: [],
      balances: new Map([[MODULE_LAUNCHPAD, BigInt(CURVE.totalSupply)]]),
      ledger: new Map(),
      athPrice: curve.priceAt(curve.newCurveState(CURVE), MOCK_TOKEN_DECIMALS),
      profile:
        i % 4 === 0
          ? {
              ta,
              banner: null,
              links: [{ label: 'Website', url: `https://${symbol.toLowerCase()}.example` }],
              updatedAt: createdAt,
              boostScore: i % 8 === 0 ? 10 : 0,
            }
          : null,
    };
    this.tokens.set(ta, mt);
    this.order.push(ta);
    this.recordActivity(creator, createdAt, 'create_token', `Created ${symbol}`, [], null, 'pump');

    const graduate = i % 5 === 0;
    const trades = graduate ? 40 : this.rng.int(8, 30);
    const span = Math.max(1, this.now() - createdAt - 60_000);
    for (let n = 0; n < trades; n++) {
      const ts = createdAt + Math.floor(((n + 1) * span) / (trades + 1));
      if (graduate && !mt.complete)
        this.curveTrade(
          mt,
          'buy',
          this.rng.pick(this.accounts),
          this.rng.big(2_000n, 5_000n) * 10n ** 6n,
          ts,
        );
      else this.randomTrade(mt, ts);
    }
  }

  private seedPoolBetweenGraduated(): void {
    const grads = this.order
      .map((ta) => this.tokens.get(ta) as MockToken)
      .filter((t) => t.poolId !== null);
    const [a, b] = grads;
    if (!a || !b) return;
    const [d0, d1] = [a.token.denom, b.token.denom].sort();
    const id = this.nextPoolId++;
    const r0 = 10_000_000_000n;
    const r1 = 10_000_000_000n;
    const lp = amm.initialShares(r0, r1);
    this.pools.set(id, {
      id,
      denom0: d0 as string,
      denom1: d1 as string,
      reserve0: r0.toString(),
      reserve1: r1.toString(),
      feeBps: 100,
      lpDenom: lpDenom(id),
      totalShares: lp.totalShares,
      source: 'user',
      creator: this.accounts[3] as Address,
      createdAt: this.now() - 2 * HOUR,
      stats: { tvlQuote: '0', volumeQuote24h: '0', feesQuote24h: '0', aprPct: null },
    });
  }

  private seedCollections(): void {
    const traits = {
      Background: ['Mud', 'Olive', 'Night', 'Chem Blue'],
      Gear: ['Helmet', 'Beret', 'Goggles', 'None'],
      Mood: ['Calm', 'Wired', 'Rekt'],
    } as const;
    for (let c = 0; c < 3; c++) {
      const address = toBech32(h(`collection-${c}`));
      const creator = this.accounts[c + 4] as Address;
      const name = ['Trench Rats', 'Chemlights', 'Mud Maps'][c] as string;
      const maxSupply = [100, 60, 40][c] as number;
      const minted = [100, 37, 0][c] as number;
      const t = this.now();
      const phases: MintPhase[] = [
        {
          index: 0,
          name: 'Allowlist',
          start: t - 3 * DAY,
          end: t - 2 * DAY,
          price: '5000000',
          perWalletLimit: 2,
          allowlist: true,
          minted: Math.min(minted, 20),
        },
        {
          index: 1,
          name: 'Public',
          start: c === 2 ? t + DAY : t - 2 * DAY,
          end: c === 0 ? t - DAY : null,
          price: '10000000',
          perWalletLimit: 5,
          allowlist: false,
          minted: Math.max(0, minted - 20),
        },
      ];
      const items: NftItem[] = [];
      const freq = new Map<string, number>();
      const rows: Array<Array<{ trait_type: string; value: string }>> = [];
      for (let n = 1; n <= minted; n++) {
        const attrs = Object.entries(traits).map(([k, vs]) => ({
          trait_type: k,
          value: this.rng.pick(vs),
        }));
        rows.push(attrs);
        for (const a of attrs)
          freq.set(`${a.trait_type}:${a.value}`, (freq.get(`${a.trait_type}:${a.value}`) ?? 0) + 1);
      }
      const scores = rows.map((attrs) =>
        attrs.reduce((s, a) => s + 1 / (freq.get(`${a.trait_type}:${a.value}`) ?? 1), 0),
      );
      const ranked = scores.map((s, i) => ({ s, i })).sort((x, y) => y.s - x.s);
      const rank = new Map(ranked.map((r, pos) => [r.i, pos + 1]));
      rows.forEach((attrs, idx) => {
        const id = String(idx + 1);
        const owner = this.rng.pick(this.accounts);
        const listed = idx % 4 === 0;
        const listing: Listing | null = listed
          ? {
              id: c * 1000 + idx + 1,
              collection: address,
              nftId: id,
              seller: owner,
              price: String(this.rng.big(8n, 40n) * 1_000_000n),
              expiresAt: null,
              createdAt: t - HOUR,
            }
          : null;
        items.push({
          collection: address,
          id,
          owner,
          ownerName: this.nameOf(owner),
          name: `${name} #${id}`,
          image: `https://media.${BRAND.domain}/${toHex(h(`nft-${c}-${id}`))}.webp`,
          attributes: attrs.map((a) => ({
            ...a,
            pct: pct(BigInt(freq.get(`${a.trait_type}:${a.value}`) ?? 0), BigInt(minted)),
          })),
          rarityRank: rank.get(idx) ?? null,
          listing,
          bestOffer: null,
          lastSale: idx % 3 === 0 ? String(this.rng.big(5n, 30n) * 1_000_000n) : null,
        });
      });
      const offers: Offer[] =
        minted > 0
          ? [
              {
                id: c * 100 + 1,
                kind: 'collection',
                collection: address,
                nftId: null,
                bidder: this.accounts[9] as Address,
                pricePerItem: '6000000',
                quantity: 3,
                remaining: 3,
                expiresAt: t + DAY,
              },
            ]
          : [];
      const listedPrices = items.flatMap((it) => (it.listing ? [BigInt(it.listing.price)] : []));
      const floor = listedPrices.length
        ? listedPrices.reduce((m, p) => (p < m ? p : m)).toString()
        : null;
      const activity: NftActivity[] = items.slice(0, 20).map((it, n) => ({
        id: `${c}:${n}`,
        ts: t - (n + 1) * 600_000,
        txHash: mockTxHash(900_000 + c * 100 + n),
        kind: n % 3 === 0 ? 'sale' : n % 3 === 1 ? 'list' : 'mint',
        collection: address,
        nftId: it.id,
        from: n % 3 === 2 ? null : it.owner,
        to: n % 3 === 1 ? null : it.owner,
        price: n % 3 === 2 ? '10000000' : (it.listing?.price ?? '9000000'),
      }));
      const collection: NftCollection = {
        address,
        name,
        symbol: name
          .split(' ')
          .map((w) => w.charAt(0))
          .join('')
          .toUpperCase(),
        description: `${name}: a mock testnet collection. Tokens have no value.`,
        image: `https://media.${BRAND.domain}/${toHex(h(`coll-${c}`))}.webp`,
        creator,
        creatorName: this.nameOf(creator),
        royaltyBps: 500,
        maxSupply,
        minted,
        transferable: true,
        revealed: c !== 1,
        phases,
        activePhase: c === 1 ? 1 : null,
        stats: {
          floor,
          volume24h: '120000000',
          volumeAll: '980000000',
          owners: new Set(items.map((i) => i.owner)).size,
          listed: listedPrices.length,
          sales24h: 4,
          change24hPct: c === 0 ? '12.5' : null,
        },
        hidden: false,
        verified: c === 0,
      };
      this.collections.set(address, { collection, items, activity, offers });
    }
  }

  private seedComments(): void {
    const bodies = [
      'gm trenches',
      'chart looks clean',
      'dev is cooking',
      'who else is in?',
      'testnet vibes only',
      'bought the dip',
    ];
    for (const ta of this.order.slice(-6)) {
      for (let n = 0; n < 4; n++) {
        const author = this.rng.pick(this.accounts);
        this.comments.push({
          id: `c${++this.commentCounter}`,
          ta,
          author,
          authorName: this.nameOf(author),
          body: this.rng.pick(bodies),
          imageUrl: null,
          parentId: null,
          likes: this.rng.int(0, 12),
          likedByMe: false,
          createdAt: this.now() - this.rng.int(1, 120) * 60_000,
        });
      }
    }
  }

  // ---------------------------------------------------------------- trades

  private nextTxRef(): { hash: string; height: number; txIndex: number } {
    this.txCounter++;
    return {
      hash: mockTxHash(this.txCounter),
      height: this.height,
      txIndex: this.pendingTxs.length,
    };
  }

  private bal(mt: MockToken, a: Address): bigint {
    return mt.balances.get(a) ?? 0n;
  }

  private move(mt: MockToken, from: Address, to: Address, amount: bigint): void {
    mt.balances.set(from, this.bal(mt, from) - amount);
    if (this.bal(mt, from) === 0n) mt.balances.delete(from);
    mt.balances.set(to, this.bal(mt, to) + amount);
  }

  private book(
    mt: MockToken,
    trader: Address,
    side: 'buy' | 'sell',
    tokens: bigint,
    quote: bigint,
    ts: UnixMs,
  ): void {
    const l = mt.ledger.get(trader) ?? {
      boughtQ: 0n,
      soldQ: 0n,
      costQ: 0n,
      realizedQ: 0n,
      trades: 0,
      first: ts,
      last: ts,
    };
    const held = this.bal(mt, trader);
    if (side === 'buy') {
      l.boughtQ += quote;
      l.costQ += quote;
    } else {
      // held is the balance before the sell: realize PnL on the sold fraction of the cost basis
      const cost = held === 0n ? 0n : (l.costQ * tokens) / held;
      l.costQ -= cost;
      l.realizedQ += quote - cost;
      l.soldQ += quote;
    }
    l.trades++;
    l.last = ts;
    mt.ledger.set(trader, l);
  }

  private pushTrade(
    mt: MockToken,
    t: Omit<Trade, 'id' | 'height' | 'txHash' | 'ta' | 'traderName' | 'tags'>,
  ): Trade {
    const ref = this.nextTxRef();
    const creator = mt.token.creator;
    const tags: Trade['tags'] = [];
    if (t.trader === creator) tags.push('creator');
    if (t.ts - mt.token.createdAt < 2_000 && t.trader !== creator) tags.push('sniper');
    const trade: Trade = {
      id: `${ref.height}:${ref.txIndex}:0`,
      height: ref.height,
      txHash: ref.hash,
      ta: mt.token.ta as TokenAddress,
      traderName: this.nameOf(t.trader),
      tags,
      ...t,
    };
    mt.trades.push(trade);
    if (compareDec(trade.priceQuote, mt.athPrice) > 0) mt.athPrice = trade.priceQuote;
    const sym = mt.token.symbol;
    const summary = `${t.side === 'buy' ? 'Bought' : 'Sold'} ${baseToDec(t.tokenAmount, MOCK_TOKEN_DECIMALS)} ${sym} for ${q(BigInt(t.quoteAmount))} ${DENOM.display}`;
    this.recordActivity(
      t.trader,
      t.ts,
      t.venue === 'curve' ? (t.side === 'buy' ? 'curve_buy' : 'curve_sell') : 'swap',
      summary,
      t.side === 'buy'
        ? [
            { denom: DENOM.base, amount: t.quoteAmount, dir: 'out' },
            { denom: mt.token.denom, amount: t.tokenAmount, dir: 'in' },
          ]
        : [
            { denom: mt.token.denom, amount: t.tokenAmount, dir: 'out' },
            { denom: DENOM.base, amount: t.quoteAmount, dir: 'in' },
          ],
      null,
      t.app,
      ref.hash,
    );
    const msgType =
      t.venue === 'curve'
        ? `/degen.launchpad.v1.Msg${t.side === 'buy' ? 'Buy' : 'Sell'}`
        : '/degen.amm.v1.MsgSwapExactIn';
    const tx: TxSummary = {
      hash: ref.hash,
      height: ref.height,
      time: t.ts,
      code: 0,
      codespace: null,
      signer: t.trader,
      fee: '1500',
      gasUsed: 98_000,
      gasWanted: 150_000,
      memo: `degen:app=${t.app ?? 'trade'};v=1`,
      app: t.app,
      msgs: [{ typeUrl: msgType, summary }],
    };
    this.pendingTxs.push(tx);
    this.txs.set(tx.hash, { ...tx, events: [], rawLog: '' });
    return trade;
  }

  /** Executes a curve trade with the real curve math. Returns null when the math refuses it. */
  curveTrade(
    mt: MockToken,
    side: 'buy' | 'sell',
    trader: Address,
    amount: bigint,
    ts: UnixMs,
  ): Trade | null {
    if (!mt.curve || mt.complete) return null;
    try {
      if (side === 'buy') {
        const r = curve.quoteBuy(mt.curve, amount, CURVE);
        const tokens = BigInt(r.tokensOut);
        const spent = BigInt(r.quoteSpent);
        if ((this.native.get(trader) ?? 0n) < spent) return null;
        this.native.set(trader, (this.native.get(trader) ?? 0n) - spent);
        this.book(mt, trader, 'buy', tokens, spent, ts);
        this.move(mt, MODULE_LAUNCHPAD, trader, tokens);
        mt.curve = r.state;
        mt.creatorFees += BigInt(r.fee.creator);
        const trade = this.pushTrade(mt, {
          ts,
          venue: 'curve',
          poolId: null,
          side,
          trader,
          tokenAmount: r.tokensOut,
          quoteAmount: r.quoteSpent,
          priceQuote: tradePrice(spent, tokens),
          mcapQuote: curve.mcapAt(r.state, CURVE.totalSupply),
          app: this.rng.pick(APPS),
        });
        if (r.completes) this.graduate(mt, ts);
        return trade;
      }
      const r = curve.quoteSell(mt.curve, amount, {
        ...CURVE,
        initialRealToken: CURVE.initialRealToken,
      });
      const out = BigInt(r.quoteOut);
      this.book(mt, trader, 'sell', amount, out, ts);
      this.move(mt, trader, MODULE_LAUNCHPAD, amount);
      this.native.set(trader, (this.native.get(trader) ?? 0n) + out);
      mt.curve = r.state;
      mt.creatorFees += BigInt(r.fee.creator);
      return this.pushTrade(mt, {
        ts,
        venue: 'curve',
        poolId: null,
        side,
        trader,
        tokenAmount: amount.toString(),
        quoteAmount: r.quoteOut,
        priceQuote: tradePrice(out, amount),
        mcapQuote: curve.mcapAt(r.state, CURVE.totalSupply),
        app: this.rng.pick(APPS),
      });
    } catch {
      return null;
    }
  }

  private graduate(mt: MockToken, ts: UnixMs): void {
    if (!mt.curve) return;
    const g = curve.graduationPreview(mt.curve.rQuote, CURVE);
    const id = this.nextPoolId++;
    const [d0, d1] = [mt.token.denom, DENOM.base].sort() as [string, string];
    const tokenFirst = d0 === mt.token.denom;
    this.pools.set(id, {
      id,
      denom0: d0,
      denom1: d1,
      reserve0: tokenFirst ? g.poolToken : g.poolQuote,
      reserve1: tokenFirst ? g.poolQuote : g.poolToken,
      feeBps: GRADUATION_FEE_BPS,
      lpDenom: lpDenom(id),
      totalShares: g.lpBurned,
      source: 'graduation',
      creator: MODULE_LAUNCHPAD,
      createdAt: ts,
      stats: { tvlQuote: '0', volumeQuote24h: '0', feesQuote24h: '0', aprPct: null },
    });
    this.move(mt, MODULE_LAUNCHPAD, MODULE_AMM, BigInt(g.poolToken));
    mt.complete = true;
    mt.graduatedAt = ts;
    mt.poolId = id;
    mt.token.status = 'graduated';
    if (mt.token.creator)
      this.recordActivity(
        mt.token.creator,
        ts,
        'graduated',
        `${mt.token.symbol} graduated to pool ${id}`,
        [],
        null,
        'pump',
      );
  }

  /** Swap on the token's graduation pool (udegen ↔ token) with the real AMM math. */
  ammTrade(
    mt: MockToken,
    side: 'buy' | 'sell',
    trader: Address,
    amountIn: bigint,
    ts: UnixMs,
  ): Trade | null {
    const pool = mt.poolId === null ? undefined : this.pools.get(mt.poolId);
    if (!pool) return null;
    const tokenIs0 = pool.denom0 === mt.token.denom;
    const rToken = BigInt(tokenIs0 ? pool.reserve0 : pool.reserve1);
    const rQuote = BigInt(tokenIs0 ? pool.reserve1 : pool.reserve0);
    try {
      const r =
        side === 'buy'
          ? amm.quoteExactIn(rQuote, rToken, amountIn, pool.feeBps, AMM_PROTOCOL_SHARE_BPS)
          : amm.quoteExactIn(rToken, rQuote, amountIn, pool.feeBps, AMM_PROTOCOL_SHARE_BPS);
      const out = BigInt(r.amountOut);
      const kept = amountIn - BigInt(r.protocolFee);
      let nToken = rToken;
      let nQuote = rQuote;
      if (side === 'buy') {
        if ((this.native.get(trader) ?? 0n) < amountIn) return null;
        this.native.set(trader, (this.native.get(trader) ?? 0n) - amountIn);
        this.book(mt, trader, 'buy', out, amountIn, ts);
        this.move(mt, MODULE_AMM, trader, out);
        nQuote += kept;
        nToken -= out;
      } else {
        this.book(mt, trader, 'sell', amountIn, out, ts);
        this.move(mt, trader, MODULE_AMM, amountIn);
        this.native.set(trader, (this.native.get(trader) ?? 0n) + out);
        nToken += kept;
        nQuote -= out;
      }
      pool.reserve0 = (tokenIs0 ? nToken : nQuote).toString();
      pool.reserve1 = (tokenIs0 ? nQuote : nToken).toString();
      const tokens = side === 'buy' ? out : amountIn;
      const quote = side === 'buy' ? amountIn : out;
      const spot = ratioToDec(
        nQuote * 10n ** BigInt(MOCK_TOKEN_DECIMALS),
        nToken * 10n ** BigInt(DENOM.exponent),
      );
      return this.pushTrade(mt, {
        ts,
        venue: 'amm',
        poolId: pool.id,
        side,
        trader,
        tokenAmount: tokens.toString(),
        quoteAmount: quote.toString(),
        priceQuote: tradePrice(quote, tokens),
        mcapQuote: ratioToDec(
          toScaled(spot, 18) * BigInt(mt.token.totalSupply),
          10n ** BigInt(18 + MOCK_TOKEN_DECIMALS),
        ),
        app: this.rng.pick(APPS),
      });
    } catch {
      return null;
    }
  }

  /** One random trade on a token: buys dominate, sells take 10–60% of a holder's bag. */
  randomTrade(mt: MockToken, ts: UnixMs): Trade | null {
    const holders = this.accounts.filter((a) => this.bal(mt, a) > 0n);
    const sell = holders.length > 0 && this.rng.next() < 0.35;
    const trader = sell ? this.rng.pick(holders) : this.rng.pick(this.accounts);
    const amount = sell
      ? (this.bal(mt, trader) * BigInt(this.rng.int(10, 60))) / 100n
      : this.rng.big(1n, 120n) * 10n ** BigInt(DENOM.exponent);
    if (amount <= 0n) return null;
    return mt.complete
      ? this.ammTrade(mt, sell ? 'sell' : 'buy', trader, amount, ts)
      : this.curveTrade(mt, sell ? 'sell' : 'buy', trader, amount, ts);
  }

  private recordActivity(
    address: Address,
    ts: UnixMs,
    kind: ActivityKind,
    summary: string,
    amounts: Activity['amounts'],
    counterparty: Address | null,
    app: AppId | null,
    txHash?: string,
  ): Activity {
    const list = this.activity.get(address) ?? [];
    const hash = txHash ?? this.nextTxRef().hash;
    const a: Activity = {
      id: `${this.height}:${list.length}:${kind}`,
      height: this.height,
      txHash: hash,
      ts,
      kind,
      summary,
      amounts,
      counterparty,
      app,
      success: true,
    };
    list.unshift(a);
    this.activity.set(address, list);
    return a;
  }

  private sealBlock(ts: UnixMs): BlockSummary & { txs: TxSummary[] } {
    const v = this.validators[this.height % this.validators.length] as ValidatorInfo;
    const block = {
      height: this.height,
      hash: toHex(h(`block-${this.height}`)).toUpperCase(),
      time: ts,
      proposer: v.operator,
      proposerMoniker: v.moniker,
      txCount: this.pendingTxs.length,
      gasUsed: this.pendingTxs.reduce((s, t) => s + t.gasUsed, 0),
      txs: this.pendingTxs,
    };
    this.blocks.unshift(block);
    if (this.blocks.length > 500) this.blocks.pop();
    this.pendingTxs = [];
    this.height++;
    return block;
  }

  /**
   * Advances the market by one block: 1–3 random trades, a sealed block, and the WS events they
   * produce (blocks, status, trades, token stats, candles, wallet activity, pools, pulse moves).
   */
  tick(timeframes: readonly Timeframe[] = []): MockEvent[] {
    const ts = this.now();
    const events: MockEvent[] = [];
    const pulseBefore = new Map(
      this.order.map((ta) => [ta, this.pulseColumnOf(this.tokens.get(ta) as MockToken, ts)]),
    );
    const n = this.rng.int(1, 3);
    for (let i = 0; i < n; i++) {
      const mt = this.tokens.get(this.rng.pick(this.order)) as MockToken;
      const trade = this.randomTrade(mt, ts);
      if (!trade) continue;
      events.push({ ch: `trades:${trade.ta}`, data: trade });
      events.push({ ch: `trades:wallet:${trade.trader}`, data: trade });
      const act = this.activity.get(trade.trader)?.[0];
      if (act) events.push({ ch: `wallet:${trade.trader}`, data: act });
      events.push({ ch: `token:${trade.ta}`, data: this.stats(mt) });
      for (const tf of timeframes) {
        const last = this.candles(mt, tf, { from: ts - TIMEFRAME_MS[tf] }).at(-1);
        if (last) events.push({ ch: `candles:${trade.ta}:${tf}`, data: last });
      }
      if (trade.poolId !== null) {
        const pool = this.pool(trade.poolId);
        if (pool) events.push({ ch: `pool:${pool.id}`, data: pool });
      }
    }
    for (const ta of this.order) {
      const mt = this.tokens.get(ta) as MockToken;
      const before = pulseBefore.get(ta) ?? null;
      const after = this.pulseColumnOf(mt, ts);
      if (before === after && !events.some((e) => e.ch === `token:${ta}`)) continue;
      if (before && before !== after)
        events.push({
          ch: `pulse:${before}`,
          data: { op: 'remove', item: this.withStats(mt) } satisfies PulseUpdate,
        });
      if (after)
        events.push({
          ch: `pulse:${after}`,
          data: { op: 'upsert', item: this.withStats(mt) } satisfies PulseUpdate,
        });
    }
    const block = this.sealBlock(ts);
    const { txs: _txs, ...summary } = block;
    events.push({ ch: 'blocks', data: summary });
    events.push({ ch: 'status', data: this.status() });
    return events;
  }

  /** Creates a new curve token (WS `tokens:new` + `pulse:new`). */
  launch(creator: Address = this.rng.pick(this.accounts)): MockEvent[] {
    const i = this.order.length;
    this.seedTokenAt(i, creator);
    const mt = this.tokens.get(this.order[this.order.length - 1] as TokenAddress) as MockToken;
    const item = this.withStats(mt);
    return [
      { ch: 'tokens:new', data: item },
      { ch: 'pulse:new', data: { op: 'upsert', item } satisfies PulseUpdate },
    ];
  }

  private seedTokenAt(i: number, creator: Address): void {
    const createdAt = this.now();
    const salt = toHex(h(`salt-live-${i}-${createdAt}`));
    const ta = deriveTA(creator, salt);
    const symbol = `${SYMBOLS[i % SYMBOLS.length] as string}${i}`;
    const fresh = curve.newCurveState(CURVE);
    this.tokens.set(ta, {
      token: {
        ta,
        denom: denomFromTA(ta),
        symbol,
        name: `${symbol} Token`,
        decimals: MOCK_TOKEN_DECIMALS,
        image: null,
        imageSha256: null,
        description: null,
        socials: {},
        creator,
        creatorName: this.nameOf(creator),
        origin: 'launchpad',
        originChain: null,
        originAddress: null,
        totalSupply: String(CURVE.totalSupply),
        createdAt,
        createdHeight: this.height,
        status: 'curve',
        hidden: false,
        verified: false,
      },
      curve: fresh,
      complete: false,
      graduatedAt: null,
      poolId: null,
      creatorFees: 0n,
      trades: [],
      balances: new Map([[MODULE_LAUNCHPAD, BigInt(CURVE.totalSupply)]]),
      ledger: new Map(),
      athPrice: curve.priceAt(fresh, MOCK_TOKEN_DECIMALS),
      profile: null,
    });
    this.order.push(ta);
  }

  // ---------------------------------------------------------------- views (DTOs)

  pulseColumnOf(mt: MockToken, now: UnixMs = this.now()): PulseColumn | null {
    if (mt.token.hidden) return null;
    if (mt.complete)
      return mt.graduatedAt !== null && now - mt.graduatedAt <= DAY ? 'migrated' : null;
    const progress = mt.curve ? curve.progressBps(CURVE.initialRealToken, mt.curve.rToken) : 0;
    if (progress >= STRETCH_BPS) return 'stretch';
    return now - mt.token.createdAt <= NEW_MAX_AGE_MS ? 'new' : null;
  }

  curveDto(mt: MockToken): CurveDto | null {
    if (!mt.curve) return null;
    return {
      progressBps: curve.progressBps(CURVE.initialRealToken, mt.curve.rToken, mt.complete),
      vQuote: mt.curve.vQuote,
      vToken: mt.curve.vToken,
      rQuote: mt.complete ? '0' : mt.curve.rQuote,
      rToken: mt.complete ? '0' : mt.curve.rToken,
      complete: mt.complete,
      graduatedPoolId: mt.poolId,
      graduatedAt: mt.graduatedAt,
      creatorFeesAccrued: mt.creatorFees.toString(),
    };
  }

  spotPrice(mt: MockToken): string {
    if (mt.complete && mt.poolId !== null) {
      const pool = this.pools.get(mt.poolId) as Pool;
      const tokenIs0 = pool.denom0 === mt.token.denom;
      const rT = BigInt(tokenIs0 ? pool.reserve0 : pool.reserve1);
      const rQ = BigInt(tokenIs0 ? pool.reserve1 : pool.reserve0);
      return ratioToDec(
        rQ * 10n ** BigInt(MOCK_TOKEN_DECIMALS),
        rT * 10n ** BigInt(DENOM.exponent),
      );
    }
    return mt.curve ? curve.priceAt(mt.curve, MOCK_TOKEN_DECIMALS) : '0';
  }

  stats(mt: MockToken): TokenStats {
    const now = this.now();
    const price = this.spotPrice(mt);
    const supply = BigInt(mt.token.totalSupply);
    const mcap = ratioToDec(toScaled(price, 18) * supply, 10n ** BigInt(18 + MOCK_TOKEN_DECIMALS));
    const change = {} as Record<Window, string>;
    const volume = {} as Record<Window, string>;
    const txns = {} as Record<Window, { buys: number; sells: number }>;
    const makers = {} as Record<Window, number>;
    for (const [w, ms] of Object.entries(WINDOWS) as Array<[Window, number]>) {
      const inWin = mt.trades.filter((t) => t.ts >= now - ms);
      const before = mt.trades.filter((t) => t.ts < now - ms).at(-1);
      const base = before?.priceQuote ?? inWin[0]?.priceQuote;
      const b = base ? toScaled(base, 18) : 0n;
      change[w] = b === 0n ? '0' : ratioToDec((toScaled(price, 18) - b) * 100n, b, 2);
      volume[w] = sumDec(inWin.map((t) => q(BigInt(t.quoteAmount))));
      txns[w] = {
        buys: inWin.filter((t) => t.side === 'buy').length,
        sells: inWin.filter((t) => t.side === 'sell').length,
      };
      makers[w] = new Set(inWin.map((t) => t.trader)).size;
    }
    const holders = this.holderBalances(mt);
    const top10 = holders.slice(0, 10).reduce((s, [, b]) => s + b, 0n);
    const creatorBal = mt.token.creator ? this.bal(mt, mt.token.creator) : 0n;
    const snipers = new Set(
      mt.trades.filter((t) => t.tags.includes('sniper')).map((t) => t.trader),
    );
    const sniperBal = [...snipers].reduce((s, a) => s + this.bal(mt, a), 0n);
    let liquidity = '0';
    if (mt.complete && mt.poolId !== null) {
      const pool = this.pools.get(mt.poolId) as Pool;
      liquidity = q(2n * BigInt(pool.denom0 === DENOM.base ? pool.reserve0 : pool.reserve1));
    } else if (mt.curve) {
      liquidity = q(BigInt(mt.curve.rQuote));
    }
    return {
      ta: mt.token.ta as TokenAddress,
      priceQuote: price,
      priceUsdSim: null,
      mcapQuote: mcap,
      liquidityQuote: liquidity,
      holders: holders.length,
      change,
      volumeQuote: volume,
      txns,
      makers,
      curve: this.curveDto(mt),
      topPoolId: mt.poolId,
      risk: {
        creatorPct: pct(creatorBal, supply),
        top10Pct: pct(top10, supply),
        snipers: snipers.size,
        snipersPct: pct(sniperBal, supply),
        bundlePct: null,
        insidersPct: null,
        creatorSold: mt.trades.some((t) => t.side === 'sell' && t.trader === mt.token.creator),
      },
      athPriceQuote: mt.athPrice,
      updatedAt: now,
    };
  }

  withStats(mt: MockToken): TokenWithStats {
    return {
      ...mt.token,
      creatorName: mt.token.creator ? this.nameOf(mt.token.creator) : null,
      stats: this.stats(mt),
    };
  }

  private isModule(a: Address): boolean {
    return a === MODULE_LAUNCHPAD || a === MODULE_AMM || a === BURN;
  }

  /** Holders without module accounts, largest first. */
  holderBalances(mt: MockToken): Array<[Address, bigint]> {
    return [...mt.balances.entries()]
      .filter(([a, b]) => b > 0n && !this.isModule(a))
      .sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0));
  }

  holders(mt: MockToken, limit: number): Holder[] {
    const supply = BigInt(mt.token.totalSupply);
    const snipers = new Set(
      mt.trades.filter((t) => t.tags.includes('sniper')).map((t) => t.trader),
    );
    const all: Array<[Address, bigint]> = [...mt.balances.entries()]
      .filter(([, b]) => b > 0n)
      .sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0));
    return all.slice(0, limit).map(([address, balance]) => {
      const tags: Holder['tags'] = [];
      if (address === mt.token.creator) tags.push('creator');
      if (address === MODULE_LAUNCHPAD) tags.push('curve', 'module');
      if (address === MODULE_AMM) tags.push('pool', 'module');
      if (address === BURN) tags.push('burn');
      if (snipers.has(address)) tags.push('sniper');
      return {
        address,
        name: this.nameOf(address),
        balance: balance.toString(),
        pct: pct(balance, supply),
        tags,
      };
    });
  }

  topTraders(mt: MockToken, limit: number): TopTrader[] {
    const price = toScaled(this.spotPrice(mt), 18);
    return [...mt.ledger.entries()]
      .map(([address, l]) => {
        const balance = this.bal(mt, address);
        const value = (price * balance) / 10n ** BigInt(18 + MOCK_TOKEN_DECIMALS - DENOM.exponent);
        const pnl = l.soldQ + value - l.boughtQ;
        return { address, l, balance, pnl };
      })
      .sort((a, b) => (b.pnl > a.pnl ? 1 : b.pnl < a.pnl ? -1 : 0))
      .slice(0, limit)
      .map(({ address, l, balance, pnl }) => ({
        address,
        name: this.nameOf(address),
        boughtQuote: q(l.boughtQ),
        soldQuote: q(l.soldQ),
        pnlQuote: q(pnl),
        balance: balance.toString(),
        trades: l.trades,
      }));
  }

  /** OHLCV from trades: `v` is quote volume in DEGEN, buckets without trades are skipped. */
  candles(mt: MockToken, tf: Timeframe, range: { from?: number; to?: number } = {}): Candle[] {
    const step = TIMEFRAME_MS[tf];
    const now = this.now();
    let from = range.from ?? 0;
    if (step < 60_000) from = Math.max(from, now - SUB_MINUTE_HISTORY_MS);
    const to = range.to ?? now;
    const buckets = new Map<number, Candle>();
    for (const t of mt.trades) {
      if (t.ts < from || t.ts > to) continue;
      const key = Math.floor(t.ts / step) * step;
      const v = q(BigInt(t.quoteAmount));
      const c = buckets.get(key);
      if (!c) {
        buckets.set(key, {
          t: key,
          o: t.priceQuote,
          h: t.priceQuote,
          l: t.priceQuote,
          c: t.priceQuote,
          v,
          n: 1,
        });
        continue;
      }
      if (compareDec(t.priceQuote, c.h) > 0) c.h = t.priceQuote;
      if (compareDec(t.priceQuote, c.l) < 0) c.l = t.priceQuote;
      c.c = t.priceQuote;
      c.v = sumDec([c.v, v]);
      c.n++;
    }
    return [...buckets.values()].sort((a, b) => a.t - b.t).slice(-MAX_CANDLES);
  }

  pool(id: number): Pool | null {
    const p = this.pools.get(id);
    if (!p) return null;
    const quoteSide =
      p.denom0 === DENOM.base ? p.reserve0 : p.denom1 === DENOM.base ? p.reserve1 : null;
    const trades = [...this.tokens.values()].flatMap((mt) =>
      mt.trades.filter((t) => t.poolId === id && t.ts >= this.now() - DAY),
    );
    const vol = trades.reduce((s, t) => s + BigInt(t.quoteAmount), 0n);
    const fees = (vol * BigInt(p.feeBps)) / 10_000n;
    const tvl = quoteSide ? 2n * BigInt(quoteSide) : 0n;
    p.stats = {
      tvlQuote: q(tvl),
      volumeQuote24h: q(vol),
      feesQuote24h: q(fees),
      aprPct: tvl === 0n ? null : ratioToDec(fees * 365n * 100n, tvl, 2),
    };
    return p;
  }

  portfolio(address: Address): Portfolio {
    const positions: Position[] = [];
    for (const mt of this.tokens.values()) {
      const balance = this.bal(mt, address);
      const l = mt.ledger.get(address);
      if (balance === 0n && !l) continue;
      const price = toScaled(this.spotPrice(mt), 18);
      const value = (price * balance) / 10n ** BigInt(18 + MOCK_TOKEN_DECIMALS - DENOM.exponent);
      const cost = l?.costQ ?? 0n;
      positions.push({
        ta: mt.token.ta as TokenAddress,
        symbol: mt.token.symbol,
        image: mt.token.image,
        decimals: mt.token.decimals,
        balance: balance.toString(),
        avgCostQuote:
          balance === 0n
            ? '0'
            : ratioToDec(
                cost * 10n ** BigInt(MOCK_TOKEN_DECIMALS),
                balance * 10n ** BigInt(DENOM.exponent),
              ),
        costBasisQuote: q(cost),
        valueQuote: q(value),
        realizedPnlQuote: q(l?.realizedQ ?? 0n),
        unrealizedPnlQuote: q(value - cost),
        boughtQuote: q(l?.boughtQ ?? 0n),
        soldQuote: q(l?.soldQ ?? 0n),
        firstTradeAt: l?.first ?? mt.token.createdAt,
        lastTradeAt: l?.last ?? mt.token.createdAt,
      });
    }
    positions.sort((a, b) => compareDec(b.valueQuote, a.valueQuote));
    return {
      address,
      name: this.nameOf(address),
      native: (this.native.get(address) ?? 0n).toString(),
      positions,
      totals: {
        valueQuote: sumDec(positions.map((p) => p.valueQuote)),
        realizedPnlQuote: sumDec(positions.map((p) => p.realizedPnlQuote)),
        unrealizedPnlQuote: sumDec(positions.map((p) => p.unrealizedPnlQuote)),
      },
    };
  }

  profile(address: Address): Profile {
    const u = this.users.get(address);
    const created = [...this.tokens.values()].filter((t) => t.token.creator === address);
    return {
      address,
      name: this.nameOf(address),
      displayName: u?.profile.displayName ?? null,
      bio: u?.profile.bio ?? null,
      avatar: u?.profile.avatar ?? null,
      x: null,
      createdTokens: created.length,
      joinedAt: created[0]?.token.createdAt ?? this.now() - 21 * DAY,
    };
  }

  user(address: Address): MockUserState {
    let u = this.users.get(address);
    if (!u) {
      u = {
        watchlist: [],
        settings: structuredClone(DEFAULT_TERMINAL_SETTINGS),
        tracked: [],
        profile: { displayName: null, bio: null, avatar: null },
      };
      this.users.set(address, u);
    }
    return u;
  }

  status(): NetworkStatus {
    const now = this.now();
    const recent = this.blocks.filter((b) => b.time >= now - 60_000);
    const txs = recent.reduce((s, b) => s + b.txCount, 0);
    return {
      chainId: CHAIN.chainIds.local,
      height: Math.max(0, this.height - 1),
      blockTimeMs: 1000,
      tps1m: Math.round((txs / 60) * 100) / 100,
      validators: this.validators.length,
      bondedPct: '67.5',
      indexerLagBlocks: 0,
      paused: { bridge: false },
    };
  }

  addComment(c: Omit<Comment, 'id' | 'likes' | 'likedByMe' | 'createdAt' | 'authorName'>): Comment {
    const comment: Comment = {
      ...c,
      id: `c${++this.commentCounter}`,
      authorName: this.nameOf(c.author),
      likes: 0,
      likedByMe: false,
      createdAt: this.now(),
    };
    this.comments.unshift(comment);
    return comment;
  }
}
