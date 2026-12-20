/**
 * Human-readable messages for confirmation screens (wallet P08) and the explorer (Scan P09):
 * `decodeMsg(any) → {typeUrl, title, summary, fields, risk}`. Every message type of the registry
 * has a decoder (a test enforces it); anything else is "Unknown message" with `danger`.
 * All strings from the message are untrusted: they are passed through `cleanText`.
 */
import { BRAND, DENOM } from '@degen/config';
import type { EncodeObjectJson } from '@degen/types';
import { addressKind, shorten } from '../address.ts';
import { formatAmount } from '../amount/format.ts';
import { toHex } from '../bytes.ts';
import { lookupType, MSG_TYPES } from '../registry/types.ts';
import { taFromDenom, poolIdFromLpDenom } from '../ta.ts';
import { cleanText } from '../text.ts';
import { formatName } from '../names.ts';

export type Risk = 'normal' | 'warn' | 'danger';

export type FieldKind =
  'address' | 'amount' | 'denom' | 'text' | 'number' | 'bool' | 'bytes' | 'time' | 'url' | 'list';

export interface DecodedField {
  label: string;
  /** Display value (already cleaned). Addresses are full, not shortened. */
  value: string;
  kind: FieldKind;
}

export interface DecodedMsg {
  typeUrl: string;
  /** Short title: "Buy on curve". */
  title: string;
  /** One sentence: "Buy PEPE for 120 DEGEN on curve". */
  summary: string;
  fields: DecodedField[];
  risk: Risk;
  /** Why the risk is not `normal`. */
  riskReason?: string;
  /** false for type URLs the SDK does not know. */
  known: boolean;
}

export interface TokenInfo {
  symbol: string;
  decimals: number;
}

export interface DecodeContext {
  /** Token metadata by denom (`udegen` is built in). Unknown tokens show base units. */
  token?: (denom: string) => TokenInfo | undefined;
  /** Primary name of an address, if known (shown next to the address). */
  name?: (address: string) => string | null | undefined;
}

type V = Record<string, unknown>;
interface Out {
  title: string;
  summary: string;
  fields: DecodedField[];
  risk?: Risk;
  riskReason?: string;
}
type Decoder = (v: V, h: Helpers) => Out;

// ---------------------------------------------------------------- helpers

class Helpers {
  constructor(private readonly ctx: DecodeContext) {}

  info(denom: string): TokenInfo | undefined {
    if (denom === DENOM.base) return { symbol: DENOM.display, decimals: DENOM.exponent };
    const t = this.ctx.token?.(denom);
    return t ? { symbol: cleanText(t.symbol, 16) || '?', decimals: t.decimals } : undefined;
  }

  /** Short label of a denom: DEGEN, PEPE, LP #3, maw1ab…cdef. */
  denomLabel(denom: string): string {
    const i = this.info(denom);
    if (i) return i.symbol;
    const ta = taFromDenom(denom);
    if (ta) return shorten(ta);
    const pool = poolIdFromLpDenom(denom);
    if (pool !== null) return `LP #${pool}`;
    return cleanText(denom, 24);
  }

  tokenLabel(ta: string): string {
    return this.denomLabel(`t/${ta}`);
  }

  /** "120 DEGEN", exact; unknown decimals → "1500000 base units of maw1ab…cdef". */
  amount(amount: unknown, denom: string): string {
    const a = String(amount ?? '0');
    const i = this.info(denom);
    if (!i) return `${a} base units of ${this.denomLabel(denom)}`;
    return `${formatAmount(a, i.decimals, { maxFrac: i.decimals })} ${i.symbol}`;
  }

  coins(list: unknown): string {
    const arr = (list as Array<{ denom: string; amount: string }> | undefined) ?? [];
    return arr.length ? arr.map((c) => this.amount(c.amount, c.denom)).join(' + ') : 'nothing';
  }

  who(address: unknown): string {
    const a = String(address ?? '');
    const n = this.ctx.name?.(a);
    return n ? formatName(cleanText(n, 24)) : addressKind(a) ? shorten(a) : cleanText(a, 24);
  }

  addr(label: string, address: unknown): DecodedField {
    const a = cleanText(String(address ?? ''), 128);
    const n = this.ctx.name?.(a);
    return { label, value: n ? `${a} (${formatName(cleanText(n, 24))})` : a, kind: 'address' };
  }

  amt(label: string, amount: unknown, denom: string): DecodedField {
    return { label, value: this.amount(amount, denom), kind: 'amount' };
  }

  text(label: string, value: unknown, max = 200): DecodedField {
    return { label, value: cleanText(String(value ?? ''), max), kind: 'text' };
  }

  num(label: string, value: unknown): DecodedField {
    return { label, value: String(value ?? '0'), kind: 'number' };
  }
}

const isZero = (x: unknown) =>
  x === undefined || x === null || x === '' || BigInt(String(x)) === 0n;
const noSlippage = 'No slippage protection: the minimum is 0';
const timeOf = (t: unknown): string => {
  const ts = t as { seconds?: string | bigint; nanos?: number } | undefined;
  if (!ts) return 'never';
  return new Date(Number(ts.seconds ?? 0) * 1000 + Math.floor((ts.nanos ?? 0) / 1e6)).toISOString();
};
const bytesHex = (b: unknown) => (b instanceof Uint8Array && b.length ? toHex(b) : '');
const pct = (bps: unknown) => `${(Number(bps ?? 0) / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

function metadataFields(h: Helpers, m: unknown): DecodedField[] {
  const md = (m ?? {}) as V;
  const out: DecodedField[] = [];
  for (const [k, label] of [
    ['description', 'Description'],
    ['imageUri', 'Image'],
    ['x', 'X'],
    ['telegram', 'Telegram'],
    ['website', 'Website'],
  ] as const) {
    if (md[k])
      out.push({ ...h.text(label, md[k], 500), kind: k === 'description' ? 'text' : 'url' });
  }
  return out;
}

const governanceOnly =
  (module: string): Decoder =>
  (v, h) => ({
    title: `Update ${module} params`,
    summary: `Change the ${module} module parameters`,
    fields: [
      h.addr('Authority', v.authority),
      h.text('Params', JSON.stringify(v.params ?? {}), 2000),
    ],
    risk: 'danger',
    riskReason: 'Governance-only message. Wallets never need to sign this',
  });

// ---------------------------------------------------------------- decoders

const routeText = (h: Helpers, routes: unknown) =>
  ((routes as Array<{ poolId: string; denomOut: string }> | undefined) ?? [])
    .map((r) => `#${r.poolId} → ${h.denomLabel(r.denomOut)}`)
    .join(', ');

const DECODERS: Record<string, Decoder> = {
  // ----- token
  '/degen.token.v1.MsgCreateToken': (v, h) => ({
    title: 'Create token',
    summary: `Create token ${cleanText(String(v.symbol), 10)} with supply ${String(v.initialSupply)} base units`,
    fields: [
      h.addr('Creator', v.creator),
      h.text('Symbol', v.symbol, 10),
      h.text('Name', v.name, 32),
      h.num('Decimals', v.decimals),
      h.num('Initial supply (base units)', v.initialSupply),
      ...(v.recipient ? [h.addr('Recipient', v.recipient)] : []),
      { label: 'Mintable', value: v.mintable ? 'Yes' : 'No', kind: 'bool' },
      ...metadataFields(h, v.metadata),
    ],
  }),
  '/degen.token.v1.MsgMint': (v, h) => ({
    title: 'Mint tokens',
    summary: `Mint ${h.amount(v.amount, `t/${v.ta}`)}${v.recipient ? ` to ${h.who(v.recipient)}` : ''}`,
    fields: [
      h.addr('Mint admin', v.mintAdmin),
      h.addr('Token', v.ta),
      h.amt('Amount', v.amount, `t/${v.ta}`),
      ...(v.recipient ? [h.addr('Recipient', v.recipient)] : []),
    ],
  }),
  '/degen.token.v1.MsgBurn': (v, h) => ({
    title: 'Burn tokens',
    summary: `Burn ${h.amount(v.amount, `t/${v.ta}`)}`,
    fields: [
      h.addr('Owner', v.owner),
      h.addr('Token', v.ta),
      h.amt('Amount', v.amount, `t/${v.ta}`),
    ],
    risk: 'warn',
    riskReason: 'Burned tokens are destroyed for good',
  }),
  '/degen.token.v1.MsgUpdateMetadata': (v, h) => ({
    title: 'Update token info',
    summary: `Update the info of ${h.tokenLabel(String(v.ta))}`,
    fields: [
      h.addr('Authority', v.authority),
      h.addr('Token', v.ta),
      ...metadataFields(h, v.metadata),
    ],
  }),
  '/degen.token.v1.MsgRenounceAdmin': (v, h) => ({
    title: 'Renounce admin',
    summary: `Give up the ${v.kind === 2 ? 'mint' : 'metadata'} admin of ${h.tokenLabel(String(v.ta))} forever`,
    fields: [
      h.addr('Admin', v.admin),
      h.addr('Token', v.ta),
      h.text('Role', v.kind === 2 ? 'Mint admin' : 'Metadata admin'),
    ],
    risk: 'warn',
    riskReason: 'Irreversible: nobody can take this role again',
  }),
  '/degen.token.v1.MsgRegisterExternal': (v, h) => ({
    title: 'Register external token',
    summary: `Register ${cleanText(String(v.symbol), 10)} (${cleanText(String(v.denom), 64)})`,
    fields: [
      h.addr('Authority', v.authority),
      h.text('Denom', v.denom),
      h.text('Symbol', v.symbol, 10),
      h.text('Name', v.name, 32),
      h.text('Origin chain', v.originChain),
    ],
    risk: 'danger',
    riskReason: 'Governance-only message. Wallets never need to sign this',
  }),
  '/degen.token.v1.MsgUpdateParams': governanceOnly('token'),

  // ----- amm
  '/degen.amm.v1.MsgCreatePool': (v, h) => ({
    title: 'Create pool',
    summary: `Create a ${h.denomLabel(String(v.denomA))}/${h.denomLabel(String(v.denomB))} pool with ${h.amount(v.amountA, String(v.denomA))} and ${h.amount(v.amountB, String(v.denomB))} (fee ${pct(v.feeBps)})`,
    fields: [
      h.addr('Creator', v.creator),
      h.amt('Deposit A', v.amountA, String(v.denomA)),
      h.amt('Deposit B', v.amountB, String(v.denomB)),
      h.text('Fee', pct(v.feeBps)),
    ],
  }),
  '/degen.amm.v1.MsgAddLiquidity': (v, h) => ({
    title: 'Add liquidity',
    summary: `Add liquidity to pool #${String(v.poolId)}`,
    fields: [
      h.addr('Sender', v.sender),
      h.num('Pool', v.poolId),
      h.num('Max A (base units)', v.maxA),
      h.num('Max B (base units)', v.maxB),
      h.amt('Min shares', v.minShares, `amm/${v.poolId}`),
    ],
    ...(isZero(v.minShares) ? { risk: 'warn' as const, riskReason: noSlippage } : {}),
  }),
  '/degen.amm.v1.MsgRemoveLiquidity': (v, h) => ({
    title: 'Remove liquidity',
    summary: `Withdraw ${String(v.shares)} shares from pool #${String(v.poolId)}`,
    fields: [
      h.addr('Sender', v.sender),
      h.num('Pool', v.poolId),
      h.num('Shares', v.shares),
      h.num('Min A (base units)', v.minA),
      h.num('Min B (base units)', v.minB),
    ],
    ...(isZero(v.minA) && isZero(v.minB) ? { risk: 'warn' as const, riskReason: noSlippage } : {}),
  }),
  '/degen.amm.v1.MsgSwapExactIn': (v, h) => {
    const tin = (v.tokenIn ?? {}) as { denom: string; amount: string };
    const routes = (v.routes as Array<{ denomOut: string }> | undefined) ?? [];
    const outDenom = routes[routes.length - 1]?.denomOut ?? '';
    return {
      title: 'Swap',
      summary: `Swap ${h.amount(tin.amount, tin.denom)} for at least ${h.amount(v.minAmountOut, outDenom)}`,
      fields: [
        h.addr('Sender', v.sender),
        h.amt('You pay', tin.amount, tin.denom),
        h.amt('You get at least', v.minAmountOut, outDenom),
        h.text('Route', routeText(h, v.routes)),
      ],
      ...(isZero(v.minAmountOut) ? { risk: 'warn' as const, riskReason: noSlippage } : {}),
    };
  },
  '/degen.amm.v1.MsgSwapExactOut': (v, h) => {
    const tout = (v.tokenOut ?? {}) as { denom: string; amount: string };
    const routes = (v.routes as Array<{ poolId: string }> | undefined) ?? [];
    return {
      title: 'Swap',
      summary: `Buy ${h.amount(tout.amount, tout.denom)} for at most ${String(v.maxAmountIn)} base units`,
      fields: [
        h.addr('Sender', v.sender),
        h.amt('You get', tout.amount, tout.denom),
        h.num('You pay at most (base units)', v.maxAmountIn),
        h.text('Route', routeText(h, routes)),
      ],
    };
  },
  '/degen.amm.v1.MsgUpdateParams': governanceOnly('amm'),

  // ----- launchpad
  '/degen.launchpad.v1.MsgCreate': (v, h) => ({
    title: 'Create coin',
    summary: `Create coin ${cleanText(String(v.symbol), 10)}${isZero(v.devBuyQuote) ? '' : ` and buy for ${h.amount(v.devBuyQuote, DENOM.base)}`}`,
    fields: [
      h.addr('Creator', v.creator),
      h.text('Symbol', v.symbol, 10),
      h.text('Name', v.name, 32),
      ...(isZero(v.devBuyQuote) ? [] : [h.amt('Dev buy', v.devBuyQuote, DENOM.base)]),
      ...metadataFields(h, v.metadata),
      { label: 'Salt', value: bytesHex(v.salt), kind: 'bytes' },
    ],
    ...(!isZero(v.devBuyQuote) && isZero(v.minTokensOut)
      ? { risk: 'warn' as const, riskReason: noSlippage }
      : {}),
  }),
  '/degen.launchpad.v1.MsgBuy': (v, h) => ({
    title: 'Buy on curve',
    summary: `Buy ${h.tokenLabel(String(v.ta))} for ${h.amount(v.quoteIn, DENOM.base)} on curve`,
    fields: [
      h.addr('Buyer', v.buyer),
      h.addr('Token', v.ta),
      h.amt('You pay', v.quoteIn, DENOM.base),
      h.amt('You get at least', v.minTokensOut, `t/${v.ta}`),
    ],
    ...(isZero(v.minTokensOut) ? { risk: 'warn' as const, riskReason: noSlippage } : {}),
  }),
  '/degen.launchpad.v1.MsgSell': (v, h) => ({
    title: 'Sell on curve',
    summary: `Sell ${h.amount(v.tokensIn, `t/${v.ta}`)} on curve`,
    fields: [
      h.addr('Seller', v.seller),
      h.addr('Token', v.ta),
      h.amt('You sell', v.tokensIn, `t/${v.ta}`),
      h.amt('You get at least', v.minQuoteOut, DENOM.base),
    ],
    ...(isZero(v.minQuoteOut) ? { risk: 'warn' as const, riskReason: noSlippage } : {}),
  }),
  '/degen.launchpad.v1.MsgClaimCreatorFees': (v, h) => ({
    title: 'Claim creator fees',
    summary: `Claim creator fees of ${h.tokenLabel(String(v.ta))}`,
    fields: [h.addr('Creator', v.creator), h.addr('Token', v.ta)],
  }),
  '/degen.launchpad.v1.MsgUpdateParams': governanceOnly('launchpad'),

  // ----- names
  '/degen.names.v1.MsgRegister': (v, h) => ({
    title: 'Register name',
    summary: `Register ${formatName(cleanText(String(v.name), 20))} for ${String(v.years)} year${v.years === 1 ? '' : 's'}`,
    fields: [
      h.addr('Owner', v.owner),
      h.text('Name', formatName(String(v.name))),
      h.num('Years', v.years),
    ],
  }),
  '/degen.names.v1.MsgRenew': (v, h) => ({
    title: 'Renew name',
    summary: `Renew ${formatName(cleanText(String(v.name), 20))} for ${String(v.years)} year${v.years === 1 ? '' : 's'}`,
    fields: [
      h.addr('Payer', v.payer),
      h.text('Name', formatName(String(v.name))),
      h.num('Years', v.years),
    ],
  }),
  '/degen.names.v1.MsgSetPrimary': (v, h) =>
    String(v.name ?? '') === ''
      ? {
          title: 'Remove primary name',
          summary: 'Show your address instead of a name',
          fields: [h.addr('Owner', v.owner)],
        }
      : {
          title: 'Set primary name',
          summary: `Show ${formatName(cleanText(String(v.name), 20))} as your name`,
          fields: [h.addr('Owner', v.owner), h.text('Name', formatName(String(v.name)))],
        },
  '/degen.names.v1.MsgSetRecords': (v, h) => {
    const r = (v.records ?? {}) as V;
    return {
      title: 'Update name records',
      summary: `Update the records of ${formatName(cleanText(String(v.name), 20))}`,
      fields: [
        h.addr('Owner', v.owner),
        h.text('Name', formatName(String(v.name))),
        ...(['avatar', 'x', 'telegram', 'website', 'text'] as const)
          .filter((k) => r[k])
          .map((k) => h.text(k.charAt(0).toUpperCase() + k.slice(1), r[k], 256)),
      ],
    };
  },
  '/degen.names.v1.MsgTransfer': (v, h) => ({
    title: 'Transfer name',
    summary: `Give ${formatName(cleanText(String(v.name), 20))} to ${h.who(v.to)}`,
    fields: [
      h.addr('Owner', v.owner),
      h.text('Name', formatName(String(v.name))),
      h.addr('New owner', v.to),
    ],
    risk: 'warn',
    riskReason: 'The name leaves your wallet',
  }),
  '/degen.names.v1.MsgUpdateParams': governanceOnly('names'),

  // ----- nftlaunch
  '/degen.nftlaunch.v1.MsgCreateCollection': (v, h) => ({
    title: 'Create collection',
    summary: `Create NFT collection ${cleanText(String(v.name), 64)} (${String(v.maxSupply)} items)`,
    fields: [
      h.addr('Creator', v.creator),
      h.text('Name', v.name, 64),
      h.text('Symbol', v.symbol, 10),
      h.num('Max supply', v.maxSupply),
      h.text('Royalty', pct(v.royaltyBps)),
      { label: 'Base URI', value: cleanText(String(v.baseUri ?? ''), 512), kind: 'url' },
      h.num('Phases', ((v.phases as unknown[]) ?? []).length),
      { label: 'Transferable', value: v.transferable ? 'Yes' : 'No', kind: 'bool' },
    ],
  }),
  '/degen.nftlaunch.v1.MsgUpdatePhases': (v, h) => ({
    title: 'Update mint phases',
    summary: `Update the mint phases of ${shorten(String(v.collection))}`,
    fields: [
      h.addr('Creator', v.creator),
      h.addr('Collection', v.collection),
      ...((v.phases as V[] | undefined) ?? []).map((p, i) => ({
        label: `Phase ${i + 1}`,
        value: `${cleanText(String(p.name), 32)}: ${h.amount(p.price, DENOM.base)}, ${timeOf(p.startTime)} – ${timeOf(p.endTime)}`,
        kind: 'text' as const,
      })),
    ],
  }),
  '/degen.nftlaunch.v1.MsgMint': (v, h) => ({
    title: 'Mint NFT',
    summary: `Mint ${String(v.quantity)} NFT${v.quantity === 1 ? '' : 's'} from ${shorten(String(v.collection))}`,
    fields: [
      h.addr('Minter', v.minter),
      h.addr('Collection', v.collection),
      h.num('Phase', v.phaseIndex),
      h.num('Quantity', v.quantity),
    ],
  }),
  '/degen.nftlaunch.v1.MsgAdminMint': (v, h) => ({
    title: 'Airdrop NFTs',
    summary: `Mint ${((v.recipients as unknown[]) ?? []).length} NFTs from ${shorten(String(v.collection))} to recipients`,
    fields: [
      h.addr('Creator', v.creator),
      h.addr('Collection', v.collection),
      { label: 'Recipients', value: ((v.recipients as string[]) ?? []).join(', '), kind: 'list' },
    ],
  }),
  '/degen.nftlaunch.v1.MsgReveal': (v, h) => ({
    title: 'Reveal collection',
    summary: `Reveal ${shorten(String(v.collection))}`,
    fields: [
      h.addr('Creator', v.creator),
      h.addr('Collection', v.collection),
      { label: 'Base URI', value: cleanText(String(v.baseUri ?? ''), 512), kind: 'url' },
    ],
  }),
  '/degen.nftlaunch.v1.MsgFreezeMetadata': (v, h) => ({
    title: 'Freeze metadata',
    summary: `Freeze the metadata of ${shorten(String(v.collection))} forever`,
    fields: [h.addr('Creator', v.creator), h.addr('Collection', v.collection)],
    risk: 'warn',
    riskReason: 'Irreversible: the metadata can never change again',
  }),
  '/degen.nftlaunch.v1.MsgWithdrawProceeds': (v, h) => ({
    title: 'Withdraw mint proceeds',
    summary: `Withdraw the mint proceeds of ${shorten(String(v.collection))}`,
    fields: [h.addr('Creator', v.creator), h.addr('Collection', v.collection)],
  }),
  '/degen.nftlaunch.v1.MsgUpdateParams': governanceOnly('nftlaunch'),

  // ----- nftmarket
  '/degen.nftmarket.v1.MsgList': (v, h) => ({
    title: 'List NFT',
    summary: `List #${cleanText(String(v.nftId), 20)} of ${shorten(String(v.collection))} for ${h.amount(v.price, DENOM.base)}`,
    fields: [
      h.addr('Seller', v.seller),
      h.addr('Collection', v.collection),
      h.text('NFT', `#${String(v.nftId)}`),
      h.amt('Price', v.price, DENOM.base),
      { label: 'Expires', value: timeOf(v.expiresAt), kind: 'time' },
    ],
  }),
  '/degen.nftmarket.v1.MsgCancelListing': (v, h) => ({
    title: 'Cancel listing',
    summary: `Cancel listing #${String(v.listingId)}`,
    fields: [h.addr('Seller', v.seller), h.num('Listing', v.listingId)],
  }),
  '/degen.nftmarket.v1.MsgBuy': (v, h) => {
    const ids = (v.listingIds as string[] | undefined) ?? [];
    return {
      title: ids.length > 1 ? 'Sweep NFTs' : 'Buy NFT',
      summary: `Buy ${ids.length} NFT${ids.length === 1 ? '' : 's'} for at most ${h.amount(v.maxTotal, DENOM.base)}`,
      fields: [
        h.addr('Buyer', v.buyer),
        { label: 'Listings', value: ids.join(', '), kind: 'list' },
        h.amt('Pay at most', v.maxTotal, DENOM.base),
      ],
    };
  },
  '/degen.nftmarket.v1.MsgMakeOffer': (v, h) => ({
    title: 'Make offer',
    summary: `Offer ${h.amount(v.price, DENOM.base)} for #${cleanText(String(v.nftId), 20)} of ${shorten(String(v.collection))}`,
    fields: [
      h.addr('Bidder', v.bidder),
      h.addr('Collection', v.collection),
      h.text('NFT', `#${String(v.nftId)}`),
      h.amt('Offer', v.price, DENOM.base),
      { label: 'Expires', value: timeOf(v.expiresAt), kind: 'time' },
    ],
  }),
  '/degen.nftmarket.v1.MsgMakeCollectionOffer': (v, h) => ({
    title: 'Make collection offer',
    summary: `Offer ${h.amount(v.pricePerItem, DENOM.base)} each for ${String(v.quantity)} items of ${shorten(String(v.collection))}`,
    fields: [
      h.addr('Bidder', v.bidder),
      h.addr('Collection', v.collection),
      h.amt('Price per item', v.pricePerItem, DENOM.base),
      h.num('Quantity', v.quantity),
      { label: 'Expires', value: timeOf(v.expiresAt), kind: 'time' },
    ],
  }),
  '/degen.nftmarket.v1.MsgAcceptOffer': (v, h) => ({
    title: 'Accept offer',
    summary: `Sell your NFT to offer #${String(v.offerId)}`,
    fields: [h.addr('Seller', v.seller), h.num('Offer', v.offerId)],
  }),
  '/degen.nftmarket.v1.MsgAcceptCollectionOffer': (v, h) => ({
    title: 'Accept collection offer',
    summary: `Sell #${cleanText(String(v.nftId), 20)} to collection offer #${String(v.offerId)}`,
    fields: [
      h.addr('Seller', v.seller),
      h.num('Offer', v.offerId),
      h.text('NFT', `#${String(v.nftId)}`),
    ],
  }),
  '/degen.nftmarket.v1.MsgCancelOffer': (v, h) => ({
    title: 'Cancel offer',
    summary: `Cancel offer #${String(v.offerId)}`,
    fields: [h.addr('Bidder', v.bidder), h.num('Offer', v.offerId)],
  }),
  '/degen.nftmarket.v1.MsgUpdateParams': governanceOnly('nftmarket'),

  // ----- bridge
  '/degen.bridge.v1.MsgBridgeOut': (v, h) => ({
    title: 'Bridge out',
    summary: `Send ${h.amount(v.amount, `t/${String(v.ta)}`)} to ${cleanText(String(v.destAddress), 64)} on ${cleanText(String(v.destChain), 32)}`,
    fields: [
      h.addr('From', v.sender),
      h.amt('Amount', v.amount, `t/${String(v.ta)}`),
      h.addr('Token', v.ta),
      h.text('Network', v.destChain, 32),
      h.text('Destination', v.destAddress, 64),
    ],
    risk: 'warn',
    riskReason: `Tokens leave ${BRAND.name}; a wrong destination address cannot be undone`,
  }),
  '/degen.bridge.v1.MsgSubmitInbound': (v, h) => ({
    title: 'Attest deposit',
    summary: `Attest a deposit of ${String(v.amount)} base units from ${cleanText(String(v.chain), 32)}`,
    fields: [
      h.addr('Attester', v.attester),
      h.text('Network', v.chain, 32),
      h.text('Origin tx', v.originTxId, 90),
      h.num('Event', v.eventIndex),
      h.text('Origin asset', v.originAsset, 64),
      h.text('Amount (base units)', v.amount, 80),
      h.addr('Recipient', v.recipient),
      h.num('Deposit nonce', v.depositNonce),
    ],
  }),
  '/degen.bridge.v1.MsgSubmitOutboundSig': (v, h) => ({
    title: 'Sign withdrawal',
    summary: `Sign the release of withdrawal #${String(v.outboundId)}`,
    fields: [h.addr('Attester', v.attester), h.num('Withdrawal', v.outboundId)],
  }),
  '/degen.bridge.v1.MsgPause': (v, h) => ({
    title: 'Pause bridge',
    summary: 'Stop all bridge deposits and withdrawals',
    fields: [h.addr('Guardian', v.guardian), h.text('Reason', v.reason, 256)],
    risk: 'warn',
    riskReason: 'Stops the bridge for everyone',
  }),
  '/degen.bridge.v1.MsgUnpause': (v, h) => ({
    title: 'Unpause bridge',
    summary: 'Resume bridge deposits and withdrawals',
    fields: [h.addr('Guardian', v.guardian)],
  }),
  '/degen.bridge.v1.MsgUpdateBridgeParams': governanceOnly('bridge'),

  // ----- standard
  '/cosmos.bank.v1beta1.MsgSend': (v, h) => ({
    title: 'Send',
    summary: `Send ${h.coins(v.amount)} to ${h.who(v.toAddress)}`,
    fields: [
      h.addr('From', v.fromAddress),
      h.addr('To', v.toAddress),
      { label: 'Amount', value: h.coins(v.amount), kind: 'amount' },
    ],
  }),
  '/cosmos.bank.v1beta1.MsgMultiSend': (v, h) => {
    const outputs = (v.outputs as Array<{ address: string; coins: unknown }> | undefined) ?? [];
    return {
      title: 'Multi-send',
      summary: `Send to ${outputs.length} ${outputs.length === 1 ? 'address' : 'addresses'}`,
      fields: outputs.map((o, i) => ({
        label: `Output ${i + 1}`,
        value: `${o.address}: ${h.coins(o.coins)}`,
        kind: 'text' as const,
      })),
      risk: 'warn',
      riskReason: 'Sends to several addresses at once',
    };
  },
  '/cosmos.nft.v1beta1.MsgSend': (v, h) => ({
    title: 'Send NFT',
    summary: `Send #${cleanText(String(v.id), 20)} of ${shorten(String(v.classId))} to ${h.who(v.receiver)}`,
    fields: [
      h.addr('From', v.sender),
      h.addr('To', v.receiver),
      h.addr('Collection', v.classId),
      h.text('NFT', `#${String(v.id)}`),
    ],
  }),
  '/cosmos.staking.v1beta1.MsgDelegate': (v, h) => {
    const c = (v.amount ?? {}) as { denom: string; amount: string };
    return {
      title: 'Stake',
      summary: `Stake ${h.amount(c.amount, c.denom)} with ${h.who(v.validatorAddress)}`,
      fields: [
        h.addr('Delegator', v.delegatorAddress),
        h.addr('Validator', v.validatorAddress),
        h.amt('Amount', c.amount, c.denom),
      ],
    };
  },
  '/cosmos.staking.v1beta1.MsgUndelegate': (v, h) => {
    const c = (v.amount ?? {}) as { denom: string; amount: string };
    return {
      title: 'Unstake',
      summary: `Unstake ${h.amount(c.amount, c.denom)} from ${h.who(v.validatorAddress)}`,
      fields: [
        h.addr('Delegator', v.delegatorAddress),
        h.addr('Validator', v.validatorAddress),
        h.amt('Amount', c.amount, c.denom),
      ],
    };
  },
  '/cosmos.staking.v1beta1.MsgBeginRedelegate': (v, h) => {
    const c = (v.amount ?? {}) as { denom: string; amount: string };
    return {
      title: 'Redelegate',
      summary: `Move ${h.amount(c.amount, c.denom)} from ${h.who(v.validatorSrcAddress)} to ${h.who(v.validatorDstAddress)}`,
      fields: [
        h.addr('Delegator', v.delegatorAddress),
        h.addr('From validator', v.validatorSrcAddress),
        h.addr('To validator', v.validatorDstAddress),
        h.amt('Amount', c.amount, c.denom),
      ],
    };
  },
  '/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation': (v, h) => {
    const c = (v.amount ?? {}) as { denom: string; amount: string };
    return {
      title: 'Cancel unstake',
      summary: `Cancel unstaking ${h.amount(c.amount, c.denom)}`,
      fields: [
        h.addr('Delegator', v.delegatorAddress),
        h.addr('Validator', v.validatorAddress),
        h.amt('Amount', c.amount, c.denom),
        h.num('Height', v.creationHeight),
      ],
    };
  },
  '/cosmos.staking.v1beta1.MsgCreateValidator': (v, h) => {
    const d = (v.description ?? {}) as V;
    const c = (v.value ?? {}) as { denom: string; amount: string };
    return {
      title: 'Create validator',
      summary: `Create validator ${cleanText(String(d.moniker ?? ''), 64)}`,
      fields: [
        h.addr('Operator', v.validatorAddress),
        h.text('Moniker', d.moniker, 64),
        h.amt('Self-stake', c.amount, c.denom),
      ],
      risk: 'warn',
      riskReason: 'Runs a validator: misbehaviour is slashed',
    };
  },
  '/cosmos.staking.v1beta1.MsgEditValidator': (v, h) => ({
    title: 'Edit validator',
    summary: `Edit validator ${h.who(v.validatorAddress)}`,
    fields: [h.addr('Operator', v.validatorAddress)],
    risk: 'warn',
    riskReason: 'Changes validator settings',
  }),
  '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward': (v, h) => ({
    title: 'Claim rewards',
    summary: `Claim staking rewards from ${h.who(v.validatorAddress)}`,
    fields: [h.addr('Delegator', v.delegatorAddress), h.addr('Validator', v.validatorAddress)],
  }),
  '/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission': (v, h) => ({
    title: 'Claim commission',
    summary: `Claim validator commission of ${h.who(v.validatorAddress)}`,
    fields: [h.addr('Validator', v.validatorAddress)],
  }),
  '/cosmos.distribution.v1beta1.MsgSetWithdrawAddress': (v, h) => ({
    title: 'Set rewards address',
    summary: `Send future staking rewards to ${h.who(v.withdrawAddress)}`,
    fields: [h.addr('Delegator', v.delegatorAddress), h.addr('Rewards go to', v.withdrawAddress)],
    risk: 'warn',
    riskReason: 'All future staking rewards go to this address',
  }),
  '/cosmos.distribution.v1beta1.MsgFundCommunityPool': (v, h) => ({
    title: 'Fund community pool',
    summary: `Donate ${h.coins(v.amount)} to the community pool`,
    fields: [
      h.addr('Depositor', v.depositor),
      { label: 'Amount', value: h.coins(v.amount), kind: 'amount' },
    ],
    risk: 'warn',
    riskReason: 'Donations cannot be returned',
  }),
  '/cosmos.gov.v1beta1.MsgVote': (v, h) => voteOut(v, h),
  '/cosmos.gov.v1.MsgVote': (v, h) => voteOut(v, h),
  '/cosmos.gov.v1beta1.MsgVoteWeighted': (v, h) => ({
    title: 'Vote',
    summary: `Weighted vote on proposal #${String(v.proposalId)}`,
    fields: [h.addr('Voter', v.voter), h.num('Proposal', v.proposalId)],
  }),
  '/cosmos.gov.v1.MsgVoteWeighted': (v, h) => ({
    title: 'Vote',
    summary: `Weighted vote on proposal #${String(v.proposalId)}`,
    fields: [h.addr('Voter', v.voter), h.num('Proposal', v.proposalId)],
  }),
  '/cosmos.gov.v1beta1.MsgDeposit': (v, h) => ({
    title: 'Deposit',
    summary: `Deposit ${h.coins(v.amount)} on proposal #${String(v.proposalId)}`,
    fields: [
      h.addr('Depositor', v.depositor),
      h.num('Proposal', v.proposalId),
      { label: 'Amount', value: h.coins(v.amount), kind: 'amount' },
    ],
  }),
  '/cosmos.gov.v1.MsgDeposit': (v, h) => ({
    title: 'Deposit',
    summary: `Deposit ${h.coins(v.amount)} on proposal #${String(v.proposalId)}`,
    fields: [
      h.addr('Depositor', v.depositor),
      h.num('Proposal', v.proposalId),
      { label: 'Amount', value: h.coins(v.amount), kind: 'amount' },
    ],
  }),
  '/cosmos.gov.v1beta1.MsgSubmitProposal': (v, h) => ({
    title: 'Submit proposal',
    summary: `Submit a governance proposal with ${h.coins(v.initialDeposit)}`,
    fields: [
      h.addr('Proposer', v.proposer),
      { label: 'Deposit', value: h.coins(v.initialDeposit), kind: 'amount' },
    ],
    risk: 'warn',
    riskReason: 'The deposit can be burned if the proposal is vetoed',
  }),
  '/cosmos.gov.v1.MsgSubmitProposal': (v, h) => ({
    title: 'Submit proposal',
    summary: `Submit "${cleanText(String(v.title ?? ''), 80)}" with ${h.coins(v.initialDeposit)}`,
    fields: [
      h.addr('Proposer', v.proposer),
      h.text('Title', v.title, 140),
      { label: 'Deposit', value: h.coins(v.initialDeposit), kind: 'amount' },
      h.num('Messages', ((v.messages as unknown[]) ?? []).length),
    ],
    risk: 'warn',
    riskReason: 'The deposit can be burned if the proposal is vetoed',
  }),
  '/cosmos.slashing.v1beta1.MsgUnjail': (v, h) => ({
    title: 'Unjail validator',
    summary: `Unjail ${h.who(v.validatorAddr)}`,
    fields: [h.addr('Validator', v.validatorAddr)],
  }),
  '/ibc.applications.transfer.v1.MsgTransfer': (v, h) => {
    const c = (v.token ?? {}) as { denom: string; amount: string };
    return {
      title: 'IBC transfer',
      summary: `Send ${h.amount(c.amount, c.denom)} to ${cleanText(String(v.receiver ?? ''), 24)} on another chain`,
      fields: [
        h.addr('Sender', v.sender),
        h.text('Receiver', v.receiver, 128),
        h.amt('Amount', c.amount, c.denom),
        h.text('Channel', v.sourceChannel, 32),
      ],
      risk: 'warn',
      riskReason: 'Funds leave this chain',
    };
  },
};

const VOTE_OPTIONS = ['Unspecified', 'Yes', 'Abstain', 'No', 'No with veto'];
function voteOut(v: V, h: Helpers): Out {
  const option = VOTE_OPTIONS[Number(v.option ?? 0)] ?? 'Unknown';
  return {
    title: 'Vote',
    summary: `Vote ${option} on proposal #${String(v.proposalId)}`,
    fields: [h.addr('Voter', v.voter), h.num('Proposal', v.proposalId), h.text('Option', option)],
  };
}

/** Type URLs that have a decoder (the registry test checks that every message type is here). */
export const DECODED_TYPE_URLS: readonly string[] = Object.keys(DECODERS);

export interface AnyLike {
  typeUrl: string;
  /** protobuf bytes (google.protobuf.Any value) or an already decoded value (EncodeObject). */
  value: Uint8Array | object;
}

function unknownMsg(typeUrl: string, reason: string): DecodedMsg {
  return {
    typeUrl,
    title: 'Unknown message',
    summary: `Unknown message ${cleanText(typeUrl, 120)}`,
    fields: [{ label: 'Type', value: cleanText(typeUrl, 200), kind: 'text' }],
    risk: 'danger',
    riskReason: reason,
    known: false,
  };
}

/** Decodes one message (protobuf `Any` or EncodeObject) into a human-readable form. */
export function decodeMsg(msg: AnyLike, ctx: DecodeContext = {}): DecodedMsg {
  const decoder = DECODERS[msg.typeUrl];
  const type = lookupType(msg.typeUrl);
  if (!decoder || !type)
    return unknownMsg(
      msg.typeUrl,
      'This wallet does not know this message. Do not sign unless you trust the site',
    );
  let value: V;
  try {
    value = (
      msg.value instanceof Uint8Array ? type.decode(msg.value) : type.fromPartial(msg.value)
    ) as V;
  } catch {
    return unknownMsg(msg.typeUrl, 'The message could not be decoded');
  }
  let out: Out;
  try {
    out = decoder(value, new Helpers(ctx));
  } catch {
    // A message with missing nested fields (a malformed tx in a block, a hostile signing request)
    // must not take down the page that shows it.
    return unknownMsg(msg.typeUrl, 'The message could not be decoded');
  }
  return {
    typeUrl: msg.typeUrl,
    title: out.title,
    summary: cleanText(out.summary, 300),
    fields: out.fields,
    risk: out.risk ?? 'normal',
    ...(out.riskReason ? { riskReason: out.riskReason } : {}),
    known: true,
  };
}

/** Decodes a proto3 JSON message (`EncodeObjectJson`, what the wallet provider receives). */
export function decodeMsgJson(msg: EncodeObjectJson, ctx: DecodeContext = {}): DecodedMsg {
  const type = lookupType(msg.typeUrl);
  if (!type || !DECODERS[msg.typeUrl])
    return unknownMsg(
      msg.typeUrl,
      'This wallet does not know this message. Do not sign unless you trust the site',
    );
  try {
    return decodeMsg({ typeUrl: msg.typeUrl, value: type.fromJSON(msg.value) as V }, ctx);
  } catch {
    return unknownMsg(msg.typeUrl, 'The message could not be decoded');
  }
}

const RISK_ORDER: Record<Risk, number> = { normal: 0, warn: 1, danger: 2 };

/** The highest risk of a tx's messages. */
export function txRisk(decoded: readonly DecodedMsg[]): Risk {
  return decoded.reduce<Risk>(
    (r, d) => (RISK_ORDER[d.risk] > RISK_ORDER[r] ? d.risk : r),
    'normal',
  );
}

/** Whether every known message type of the registry has a decoder. */
export function missingDecoders(): string[] {
  return [...MSG_TYPES.keys()].filter((url) => !DECODERS[url]);
}

export { decodeTxBytes, type RawTxView } from './tx.ts';
