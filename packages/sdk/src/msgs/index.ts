/**
 * Typed builders for every Msg of 01 (+ the standard ones apps send). Each validates its input
 * with zod and returns an EncodeObject ready for `TxManager` / a wallet: amounts are integer
 * strings in base units, never floats; the server and the chain decide the actual outcome.
 *
 *   msgs.launchpad.buy({ buyer, ta, quoteIn: '120000000', minTokensOut })
 */
import type {
  ammV1,
  bridgeV1,
  launchpadV1,
  namesV1,
  nftlaunchV1,
  nftmarketV1,
  tokenV1,
} from '@degen/proto-ts';
import type { EncodeObject } from '../types.ts';
import {
  account,
  amount,
  bps,
  bytes32,
  bytesOfLength,
  coin,
  denom,
  label,
  name,
  nftId,
  optionalRoot,
  parse,
  positiveAmount,
  sha256Hex,
  symbol,
  ta,
  text,
  timestamp,
  uint32,
  uint64,
  url,
  valoper,
  z,
} from './schema.ts';

export * as schema from './schema.ts';

/** EncodeObject whose value has the generated protobuf type. */
export interface TypedEncodeObject<U extends string, V> extends EncodeObject {
  typeUrl: U;
  value: V;
}

function builder<U extends string, S extends z.ZodMiniType, V>(
  typeUrl: U,
  schema: S,
  map: (input: z.output<S>) => V,
): (input: z.input<S>) => TypedEncodeObject<U, V> {
  return (input) => ({ typeUrl, value: map(parse(schema, input, typeUrl.slice(1))) });
}

const optional = <S extends z.ZodMiniType>(s: S) => z.optional(s);
const IMAGE_SCHEMES = ['https', 'ipfs', 'ar'] as const;
const X_HOSTS = ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'];
const TELEGRAM_HOSTS = ['t.me', 'www.t.me'];

// ---------------------------------------------------------------- token

const metadata = z.object({
  /** Up to x/token params.max_description_len (default 280) characters; the chain enforces it. */
  description: optional(text(4096)),
  imageUri: optional(url(512, IMAGE_SCHEMES)),
  imageSha256: optional(sha256Hex),
  x: optional(url(256, ['https'], X_HOSTS)),
  telegram: optional(url(256, ['https'], TELEGRAM_HOSTS)),
  website: optional(url(256, ['https'])),
});
type MetadataIn = z.output<typeof metadata>;
const toMetadata = (m: MetadataIn | undefined): tokenV1.Metadata => ({
  description: m?.description ?? '',
  imageUri: m?.imageUri ?? '',
  imageSha256: m?.imageSha256 ?? '',
  x: m?.x ?? '',
  telegram: m?.telegram ?? '',
  website: m?.website ?? '',
});

/** AdminKind of x/token (01 §6). */
export const AdminKind = { METADATA: 1, MINT: 2 } as const;
/** Origin of x/token (01 §6). */
export const Origin = { NATIVE: 1, LAUNCHPAD: 2, STANDARD: 3, BRIDGE: 4, IBC: 5 } as const;

export const token = {
  createToken: builder(
    '/degen.token.v1.MsgCreateToken',
    z.object({
      creator: account,
      salt: bytes32,
      symbol,
      name: label(32, 1),
      decimals: uint32.check(z.refine((n) => n <= 18, 'decimals must be 0..18')),
      initialSupply: amount,
      recipient: optional(account),
      metadata: optional(metadata),
      mintable: optional(z.boolean()),
    }),
    (v): tokenV1.MsgCreateToken => ({
      creator: v.creator,
      salt: v.salt,
      symbol: v.symbol,
      name: v.name,
      decimals: v.decimals,
      initialSupply: v.initialSupply,
      recipient: v.recipient ?? '',
      metadata: toMetadata(v.metadata),
      mintable: v.mintable ?? false,
    }),
  ),
  mint: builder(
    '/degen.token.v1.MsgMint',
    z.object({ mintAdmin: account, ta, amount: positiveAmount, recipient: optional(account) }),
    (v): tokenV1.MsgMint => ({
      mintAdmin: v.mintAdmin,
      ta: v.ta,
      amount: v.amount,
      recipient: v.recipient ?? '',
    }),
  ),
  burn: builder(
    '/degen.token.v1.MsgBurn',
    z.object({ owner: account, ta, amount: positiveAmount }),
    (v): tokenV1.MsgBurn => ({ owner: v.owner, ta: v.ta, amount: v.amount }),
  ),
  updateMetadata: builder(
    '/degen.token.v1.MsgUpdateMetadata',
    z.object({ authority: account, ta, metadata }),
    (v): tokenV1.MsgUpdateMetadata => ({
      authority: v.authority,
      ta: v.ta,
      metadata: toMetadata(v.metadata),
    }),
  ),
  /** Irreversible: the admin role is gone for good. `decode` marks it `warn`. */
  renounceAdmin: builder(
    '/degen.token.v1.MsgRenounceAdmin',
    z.object({ admin: account, ta, kind: z.union([z.literal(1), z.literal(2)]) }),
    (v): tokenV1.MsgRenounceAdmin => ({ admin: v.admin, ta: v.ta, kind: v.kind }),
  ),
  /** Governance only (authority = x/gov). */
  registerExternal: builder(
    '/degen.token.v1.MsgRegisterExternal',
    z.object({
      authority: account,
      denom,
      symbol,
      name: label(32, 1),
      decimals: uint32.check(z.refine((n) => n <= 18, 'decimals must be 0..18')),
      origin: z.union([z.literal(4), z.literal(5)]),
      originChain: label(64, 1),
      originAddress: label(128),
      metadata: optional(metadata),
    }),
    (v): tokenV1.MsgRegisterExternal => ({
      authority: v.authority,
      denom: v.denom,
      symbol: v.symbol,
      name: v.name,
      decimals: v.decimals,
      origin: v.origin,
      originChain: v.originChain,
      originAddress: v.originAddress,
      metadata: toMetadata(v.metadata),
    }),
  ),
};

// ---------------------------------------------------------------- amm

const route = z.object({ poolId: uint64, denomOut: denom });
const routes = z
  .array(route)
  .check(z.minLength(1, 'at least one hop'), z.maxLength(8, 'too many hops'));

export const amm = {
  createPool: builder(
    '/degen.amm.v1.MsgCreatePool',
    z.object({
      creator: account,
      denomA: denom,
      amountA: positiveAmount,
      denomB: denom,
      amountB: positiveAmount,
      feeBps: bps,
    }),
    (v): ammV1.MsgCreatePool => ({ ...v }),
  ),
  addLiquidity: builder(
    '/degen.amm.v1.MsgAddLiquidity',
    z.object({
      sender: account,
      poolId: uint64,
      maxA: positiveAmount,
      maxB: positiveAmount,
      minShares: amount,
    }),
    (v): ammV1.MsgAddLiquidity => ({ ...v }),
  ),
  removeLiquidity: builder(
    '/degen.amm.v1.MsgRemoveLiquidity',
    z.object({
      sender: account,
      poolId: uint64,
      shares: positiveAmount,
      minA: amount,
      minB: amount,
    }),
    (v): ammV1.MsgRemoveLiquidity => ({ ...v }),
  ),
  swapExactIn: builder(
    '/degen.amm.v1.MsgSwapExactIn',
    z.object({ sender: account, routes, tokenIn: coin, minAmountOut: amount }),
    (v): ammV1.MsgSwapExactIn => ({
      sender: v.sender,
      routes: v.routes,
      tokenIn: v.tokenIn,
      minAmountOut: v.minAmountOut,
    }),
  ),
  swapExactOut: builder(
    '/degen.amm.v1.MsgSwapExactOut',
    z.object({ sender: account, routes, tokenOut: coin, maxAmountIn: positiveAmount }),
    (v): ammV1.MsgSwapExactOut => ({
      sender: v.sender,
      routes: v.routes,
      tokenOut: v.tokenOut,
      maxAmountIn: v.maxAmountIn,
    }),
  ),
};

// ---------------------------------------------------------------- launchpad

export const launchpad = {
  /** Create a coin on the bonding curve (salt from `grindSalt` for the vanity suffix). */
  create: builder(
    '/degen.launchpad.v1.MsgCreate',
    z.object({
      creator: account,
      salt: bytes32,
      symbol,
      name: label(32, 1),
      metadata: optional(metadata),
      devBuyQuote: optional(amount),
      minTokensOut: optional(amount),
    }),
    (v): launchpadV1.MsgCreate => ({
      creator: v.creator,
      salt: v.salt,
      symbol: v.symbol,
      name: v.name,
      metadata: toMetadata(v.metadata),
      devBuyQuote: v.devBuyQuote ?? '0',
      minTokensOut: v.minTokensOut ?? '0',
    }),
  ),
  buy: builder(
    '/degen.launchpad.v1.MsgBuy',
    z.object({ buyer: account, ta, quoteIn: positiveAmount, minTokensOut: amount }),
    (v): launchpadV1.MsgBuy => ({ ...v }),
  ),
  sell: builder(
    '/degen.launchpad.v1.MsgSell',
    z.object({ seller: account, ta, tokensIn: positiveAmount, minQuoteOut: amount }),
    (v): launchpadV1.MsgSell => ({ ...v }),
  ),
  claimCreatorFees: builder(
    '/degen.launchpad.v1.MsgClaimCreatorFees',
    z.object({ creator: account, ta }),
    (v): launchpadV1.MsgClaimCreatorFees => ({ ...v }),
  ),
};

// ---------------------------------------------------------------- names

const years = uint32.check(z.refine((n) => n >= 1 && n <= 100, 'years must be 1..100'));

export const names = {
  register: builder(
    '/degen.names.v1.MsgRegister',
    z.object({ owner: account, name, years }),
    (v): namesV1.MsgRegister => ({ ...v }),
  ),
  renew: builder(
    '/degen.names.v1.MsgRenew',
    z.object({ payer: account, name, years }),
    (v): namesV1.MsgRenew => ({ ...v }),
  ),
  /** `name: ''` removes the primary name (01 §9). */
  setPrimary: builder(
    '/degen.names.v1.MsgSetPrimary',
    z.object({ owner: account, name: z.union([z.literal(''), name]) }),
    (v): namesV1.MsgSetPrimary => ({ ...v }),
  ),
  setRecords: builder(
    '/degen.names.v1.MsgSetRecords',
    z.object({
      owner: account,
      name,
      records: z.object({
        avatar: optional(label(256)),
        x: optional(url(256, ['https'], X_HOSTS)),
        telegram: optional(url(256, ['https'], TELEGRAM_HOSTS)),
        website: optional(url(256, ['https'])),
        text: optional(text(256)),
      }),
    }),
    (v): namesV1.MsgSetRecords => ({
      owner: v.owner,
      name: v.name,
      records: {
        avatar: v.records.avatar ?? '',
        x: v.records.x ?? '',
        telegram: v.records.telegram ?? '',
        website: v.records.website ?? '',
        text: v.records.text ?? '',
      },
    }),
  ),
  /** Gives the name away. `decode` marks it `warn`. */
  transfer: builder(
    '/degen.names.v1.MsgTransfer',
    z.object({ owner: account, name, to: account }),
    (v): namesV1.MsgTransfer => ({ ...v }),
  ),
};

// ---------------------------------------------------------------- nftlaunch

const phase = z.object({
  name: label(32, 1),
  start: timestamp,
  end: optional(timestamp),
  price: amount,
  perWalletLimit: uint32,
  merkleRoot: optionalRoot,
});
const phases = z.array(phase).check(z.maxLength(10, 'at most 10 phases'));
type PhaseIn = z.output<typeof phase>;
const toPhase = (p: PhaseIn): nftlaunchV1.Phase => ({
  name: p.name,
  startTime: p.start,
  endTime: p.end,
  price: p.price,
  perWalletLimit: p.perWalletLimit,
  merkleRoot: p.merkleRoot,
});
const NFT_URI = ['https', 'ipfs'] as const;
const collection = ta;

export const nftlaunch = {
  createCollection: builder(
    '/degen.nftlaunch.v1.MsgCreateCollection',
    z
      .object({
        creator: account,
        salt: bytes32,
        symbol,
        name: label(64, 1),
        description: optional(text(1000)),
        imageUri: optional(url(512, NFT_URI)),
        /** empty = not revealed yet (01 §10): the placeholder is required then */
        baseUri: optional(
          url(512, NFT_URI).check(z.refine((s) => s.endsWith('/'), 'base URI must end with "/"')),
        ),
        placeholderUri: optional(url(512, NFT_URI)),
        maxSupply: uint32.check(
          z.refine((n) => n >= 1 && n <= 100_000, 'max supply must be 1..100000'),
        ),
        royaltyBps: uint32.check(z.refine((n) => n <= 1000, 'royalty must be at most 1000 bps')),
        royaltyRecipient: optional(account),
        transferable: optional(z.boolean()),
        adminMint: optional(z.boolean()),
        phases,
      })
      .check(
        z.refine(
          (v) => !!v.baseUri || !!v.placeholderUri,
          'a base URI or a placeholder URI is required',
        ),
      ),
    (v): nftlaunchV1.MsgCreateCollection => ({
      creator: v.creator,
      salt: v.salt,
      symbol: v.symbol,
      name: v.name,
      description: v.description ?? '',
      imageUri: v.imageUri ?? '',
      baseUri: v.baseUri ?? '',
      placeholderUri: v.placeholderUri ?? '',
      maxSupply: v.maxSupply,
      royaltyBps: v.royaltyBps,
      royaltyRecipient: v.royaltyRecipient ?? '',
      transferable: v.transferable ?? true,
      adminMint: v.adminMint ?? false,
      phases: v.phases.map(toPhase),
    }),
  ),
  updatePhases: builder(
    '/degen.nftlaunch.v1.MsgUpdatePhases',
    z.object({ creator: account, collection, phases }),
    (v): nftlaunchV1.MsgUpdatePhases => ({
      creator: v.creator,
      collection: v.collection,
      phases: v.phases.map(toPhase),
    }),
  ),
  /** Mint in a phase; `merkleProof` from `merkle.proof(tree, minter)` for allowlist phases. */
  mint: builder(
    '/degen.nftlaunch.v1.MsgMint',
    z.object({
      minter: account,
      collection,
      phaseIndex: uint32,
      quantity: uint32.check(z.refine((n) => n >= 1 && n <= 10, 'quantity must be 1..10')),
      merkleProof: optional(z.array(bytes32).check(z.maxLength(32, 'proof too long'))),
    }),
    (v): nftlaunchV1.MsgMint => ({
      minter: v.minter,
      collection: v.collection,
      phaseIndex: v.phaseIndex,
      quantity: v.quantity,
      merkleProof: v.merkleProof ?? [],
    }),
  ),
  adminMint: builder(
    '/degen.nftlaunch.v1.MsgAdminMint',
    z.object({
      creator: account,
      collection,
      recipients: z
        .array(account)
        .check(z.minLength(1), z.maxLength(100, 'at most 100 recipients')),
    }),
    (v): nftlaunchV1.MsgAdminMint => ({ ...v }),
  ),
  reveal: builder(
    '/degen.nftlaunch.v1.MsgReveal',
    z.object({
      creator: account,
      collection,
      baseUri: url(512, NFT_URI).check(
        z.refine((s) => s.endsWith('/'), 'base URI must end with "/"'),
      ),
    }),
    (v): nftlaunchV1.MsgReveal => ({ ...v }),
  ),
  freezeMetadata: builder(
    '/degen.nftlaunch.v1.MsgFreezeMetadata',
    z.object({ creator: account, collection }),
    (v): nftlaunchV1.MsgFreezeMetadata => ({ ...v }),
  ),
  withdrawProceeds: builder(
    '/degen.nftlaunch.v1.MsgWithdrawProceeds',
    z.object({ creator: account, collection }),
    (v): nftlaunchV1.MsgWithdrawProceeds => ({ ...v }),
  ),
};

// ---------------------------------------------------------------- nftmarket

export const nftmarket = {
  list: builder(
    '/degen.nftmarket.v1.MsgList',
    z.object({
      seller: account,
      collection,
      nftId,
      price: positiveAmount,
      expiresAt: optional(timestamp),
    }),
    (v): nftmarketV1.MsgList => ({ ...v, expiresAt: v.expiresAt }),
  ),
  cancelListing: builder(
    '/degen.nftmarket.v1.MsgCancelListing',
    z.object({ seller: account, listingId: uint64 }),
    (v): nftmarketV1.MsgCancelListing => ({ ...v }),
  ),
  /** Buy (sweep) up to 20 listings, paying at most `maxTotal`. */
  buy: builder(
    '/degen.nftmarket.v1.MsgBuy',
    z.object({
      buyer: account,
      listingIds: z
        .array(uint64)
        .check(z.minLength(1), z.maxLength(20, 'at most 20 listings per sweep')),
      maxTotal: positiveAmount,
    }),
    (v): nftmarketV1.MsgBuy => ({ ...v }),
  ),
  makeOffer: builder(
    '/degen.nftmarket.v1.MsgMakeOffer',
    z.object({
      bidder: account,
      collection,
      nftId,
      price: positiveAmount,
      expiresAt: optional(timestamp),
    }),
    (v): nftmarketV1.MsgMakeOffer => ({ ...v, expiresAt: v.expiresAt }),
  ),
  makeCollectionOffer: builder(
    '/degen.nftmarket.v1.MsgMakeCollectionOffer',
    z.object({
      bidder: account,
      collection,
      pricePerItem: positiveAmount,
      quantity: uint32.check(z.refine((n) => n >= 1 && n <= 100_000, 'quantity must be 1..100000')),
      expiresAt: optional(timestamp),
    }),
    (v): nftmarketV1.MsgMakeCollectionOffer => ({ ...v, expiresAt: v.expiresAt }),
  ),
  acceptOffer: builder(
    '/degen.nftmarket.v1.MsgAcceptOffer',
    z.object({ seller: account, offerId: uint64 }),
    (v): nftmarketV1.MsgAcceptOffer => ({ ...v }),
  ),
  acceptCollectionOffer: builder(
    '/degen.nftmarket.v1.MsgAcceptCollectionOffer',
    z.object({ seller: account, offerId: uint64, nftId }),
    (v): nftmarketV1.MsgAcceptCollectionOffer => ({ ...v }),
  ),
  cancelOffer: builder(
    '/degen.nftmarket.v1.MsgCancelOffer',
    z.object({ bidder: account, offerId: uint64 }),
    (v): nftmarketV1.MsgCancelOffer => ({ ...v }),
  ),
};

// ---------------------------------------------------------------- governance params

/**
 * MsgUpdateParams of every degen module. Only x/gov may send them (authority); apps never do,
 * and `decode` shows them as `danger`. `params` is the module's full Params object.
 */
function updateParams<U extends string>(typeUrl: U) {
  return builder(
    typeUrl,
    z.object({ authority: account, params: z.record(z.string(), z.unknown()) }),
    (v) => ({
      authority: v.authority,
      params: v.params,
    }),
  );
}
export const governance = {
  token: updateParams('/degen.token.v1.MsgUpdateParams'),
  amm: updateParams('/degen.amm.v1.MsgUpdateParams'),
  launchpad: updateParams('/degen.launchpad.v1.MsgUpdateParams'),
  names: updateParams('/degen.names.v1.MsgUpdateParams'),
  nftlaunch: updateParams('/degen.nftlaunch.v1.MsgUpdateParams'),
  nftmarket: updateParams('/degen.nftmarket.v1.MsgUpdateParams'),
};

// ---------------------------------------------------------------- standard modules

const coins = z.pipe(
  z.union([coin, z.array(coin).check(z.minLength(1, 'at least one coin'))]),
  z.transform((c: z.output<typeof coin> | Array<z.output<typeof coin>>) =>
    (Array.isArray(c) ? c : [c])
      .slice()
      .sort((a, b) => (a.denom < b.denom ? -1 : a.denom > b.denom ? 1 : 0)),
  ),
);

export const bank = {
  /** Native or token transfer. `to` must be a wallet: a TA is refused ("That is a token address"). */
  send: builder(
    '/cosmos.bank.v1beta1.MsgSend',
    z.object({ from: account, to: account, amount: coins }),
    (v) => ({ fromAddress: v.from, toAddress: v.to, amount: v.amount }),
  ),
};

export const nft = {
  /** x/nft transfer of one item (collection = class id). */
  send: builder(
    '/cosmos.nft.v1beta1.MsgSend',
    z.object({ sender: account, receiver: account, collection, nftId }),
    (v) => ({ classId: v.collection, id: v.nftId, sender: v.sender, receiver: v.receiver }),
  ),
};

export const staking = {
  delegate: builder(
    '/cosmos.staking.v1beta1.MsgDelegate',
    z.object({ delegator: account, validator: valoper, amount: coin }),
    (v) => ({ delegatorAddress: v.delegator, validatorAddress: v.validator, amount: v.amount }),
  ),
  undelegate: builder(
    '/cosmos.staking.v1beta1.MsgUndelegate',
    z.object({ delegator: account, validator: valoper, amount: coin }),
    (v) => ({ delegatorAddress: v.delegator, validatorAddress: v.validator, amount: v.amount }),
  ),
  redelegate: builder(
    '/cosmos.staking.v1beta1.MsgBeginRedelegate',
    z.object({ delegator: account, from: valoper, to: valoper, amount: coin }),
    (v) => ({
      delegatorAddress: v.delegator,
      validatorSrcAddress: v.from,
      validatorDstAddress: v.to,
      amount: v.amount,
    }),
  ),
};

export const distribution = {
  /** Boost payments of the screener (P12) use this msg with memo extras `{ boost: ta }` (02 §1.6). */
  fundCommunityPool: builder(
    '/cosmos.distribution.v1beta1.MsgFundCommunityPool',
    z.object({ depositor: account, amount: coins }),
    (v) => ({ depositor: v.depositor, amount: v.amount }),
  ),
  withdrawRewards: builder(
    '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
    z.object({ delegator: account, validator: valoper }),
    (v) => ({ delegatorAddress: v.delegator, validatorAddress: v.validator }),
  ),
};

/** gov v1 vote options. */
export const VoteOption = { YES: 1, ABSTAIN: 2, NO: 3, NO_WITH_VETO: 4 } as const;

export const gov = {
  vote: builder(
    '/cosmos.gov.v1.MsgVote',
    z.object({
      voter: account,
      proposalId: uint64,
      option: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      metadata: optional(label(255)),
    }),
    (v) => ({
      proposalId: BigInt(v.proposalId),
      voter: v.voter,
      option: v.option,
      metadata: v.metadata ?? '',
    }),
  ),
};

/** Bridge network id of x/bridge params and packages/config/bridge.json (`base-sepolia`). */
const bridgeChain = z
  .string()
  .check(z.regex(/^[a-z0-9][a-z0-9-]{1,31}$/, 'Expected a bridge network id like base-sepolia'));
/** EVM (0x…, EIP-55 checked by the chain) or Solana (base58) address. */
const externalAddress = z
  .string()
  .check(
    z.regex(
      /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/,
      'Expected an EVM (0x…) or Solana address',
    ),
  );
/** EVM tx hash (0x + 64 lowercase hex) or Solana signature (base58, 64 bytes). */
const originTx = z
  .string()
  .check(z.regex(/^(0x[0-9a-f]{64}|[1-9A-HJ-NP-Za-km-z]{64,88})$/, 'Expected an origin tx id'));
const releaseSignature = bytesOfLength(
  [64, 65],
  'a 64-byte ed25519 or 65-byte secp256k1 signature',
);

/** x/bridge (01 §12, P14). Amounts are base units of the wrapped token; the chain enforces limits. */
export const bridge = {
  /**
   * Withdraw a bridged token to its origin network: burns `amount` of `ta` now; attesters sign the release and a
   * relayer pays `destAddress` on `destChain`.
   */
  out: builder(
    '/degen.bridge.v1.MsgBridgeOut',
    z.object({
      sender: account,
      ta,
      amount: positiveAmount,
      destChain: bridgeChain,
      destAddress: externalAddress,
    }),
    (v): bridgeV1.MsgBridgeOut => ({ ...v }),
  ),
  /** Attester vote on an external deposit (services/bridge-attester). */
  submitInbound: builder(
    '/degen.bridge.v1.MsgSubmitInbound',
    z.object({
      attester: account,
      chain: bridgeChain,
      originTxId: originTx,
      eventIndex: uint32,
      originAsset: externalAddress,
      amount: positiveAmount,
      recipient: account,
      depositNonce: uint64,
    }),
    (v): bridgeV1.MsgSubmitInbound => ({ ...v }),
  ),
  /** Attester signature of an outbound release payload. */
  submitOutboundSig: builder(
    '/degen.bridge.v1.MsgSubmitOutboundSig',
    z.object({ attester: account, outboundId: uint64, signature: releaseSignature }),
    (v): bridgeV1.MsgSubmitOutboundSig => ({ ...v }),
  ),
  /** Guardian circuit breaker. */
  pause: builder(
    '/degen.bridge.v1.MsgPause',
    z.object({ guardian: account, reason: text(256) }),
    (v): bridgeV1.MsgPause => ({ ...v }),
  ),
  unpause: builder(
    '/degen.bridge.v1.MsgUnpause',
    z.object({ guardian: account }),
    (v): bridgeV1.MsgUnpause => ({ ...v }),
  ),
};
