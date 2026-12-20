import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ammV1, launchpadV1, namesV1, nftlaunchV1, nftmarketV1, tokenV1 } from '../src/index.ts';
import {
  MsgBurn,
  MsgCreateToken,
  Origin,
  Token,
  eventTypes,
  typeUrls,
  PROTOBUF_PACKAGE,
} from '../src/generated/degen/token/v1/index.ts';
import {
  eventTypes as parseEventTypes,
  findPackages,
  msgTypes,
  namespaceName,
} from '../scripts/generate.ts';

const here = dirname(fileURLToPath(import.meta.url));
const protoDir = join(here, '../../../chain/proto');
const tokenProto = (file: string): string =>
  readFileSync(join(protoDir, 'degen/token/v1', file), 'utf8');

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const fromHex = (h: string): Uint8Array =>
  Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

// Same bytes as wireGoldenMsgCreateToken in chain/x/token/types/wire_test.go (Go encoding).
const GOLDEN_MSG_CREATE_TOKEN =
  '0a0763726561746f72122001010101010101010101010101010101010101010101010101010101010101011a045045504522045065706528063204313030303a09726563697069656e7442210a0466726f67121968747470733a2f2f696d672e6578616d706c652f702e706e674801';

const goldenMsg = (): MsgCreateToken =>
  MsgCreateToken.fromPartial({
    creator: 'creator',
    salt: new Uint8Array(32).fill(1),
    symbol: 'PEPE',
    name: 'Pepe',
    decimals: 6,
    initialSupply: '1000',
    recipient: 'recipient',
    metadata: { description: 'frog', imageUri: 'https://img.example/p.png' },
    mintable: true,
  });

describe('degen.token.v1 codecs', () => {
  it('encode exactly like the Go codec', () => {
    expect(hex(MsgCreateToken.encode(goldenMsg()).finish())).toBe(GOLDEN_MSG_CREATE_TOKEN);
  });

  it('decode the Go bytes', () => {
    const decoded = MsgCreateToken.decode(fromHex(GOLDEN_MSG_CREATE_TOKEN));
    expect(decoded).toEqual(goldenMsg());
  });

  it('keep integers as strings (forceLong=string, sdk.Int as string)', () => {
    const token = Token.fromPartial({
      ta: 'ta',
      totalSupply: '340282366920938463463374607431768211455',
      createdHeight: '9007199254740993', // > Number.MAX_SAFE_INTEGER
      createdTime: { seconds: '1767225600', nanos: 5 },
      origin: Origin.ORIGIN_LAUNCHPAD,
    });
    const back = Token.decode(Token.encode(token).finish());
    expect(back.createdHeight).toBe('9007199254740993');
    expect(back.totalSupply).toBe('340282366920938463463374607431768211455');
    expect(back.createdTime).toEqual({ seconds: '1767225600', nanos: 5 });
    expect(Token.toJSON(back)).toMatchObject({ origin: 'ORIGIN_LAUNCHPAD' });
  });

  it('encode a simple message to the expected wire bytes', () => {
    // owner=1 "a", ta=2 "b", amount=3 "1"
    const bz = MsgBurn.encode({ owner: 'a', ta: 'b', amount: '1' }).finish();
    expect(hex(bz)).toBe('0a0161120162' + '1a0131');
  });

  it('JSON uses base64 bytes and camelCase', () => {
    const json = MsgCreateToken.toJSON(goldenMsg()) as Record<string, unknown>;
    expect(json['salt']).toBe(Buffer.from(new Uint8Array(32).fill(1)).toString('base64'));
    expect(json['initialSupply']).toBe('1000');
    expect(MsgCreateToken.fromJSON(json)).toEqual(goldenMsg());
  });
});

// Same bytes as wireGoldenMsgSwapExactIn in chain/x/amm/types/wire_test.go.
const GOLDEN_MSG_SWAP_EXACT_IN =
  '0a0673656e646572120708011203742f61120808ac021203742f621a0b0a03742f63120431303030220137';
// Same bytes as wireGoldenMsgCreate in chain/x/launchpad/types/wire_test.go.
const GOLDEN_MSG_CREATE =
  '0a0763726561746f72122002020202020202020202020202020202020202020202020202020202020202021a0450554d50220450756d702a1d0a056375727665321468747470733a2f2f70756d702e6578616d706c6532093130303030303030303a0131';

describe('degen.amm.v1 and degen.launchpad.v1 codecs', () => {
  it('MsgSwapExactIn encodes and decodes like Go (repeated routes, coin)', () => {
    const msg = ammV1.MsgSwapExactIn.fromPartial({
      sender: 'sender',
      routes: [
        { poolId: '1', denomOut: 't/a' },
        { poolId: '300', denomOut: 't/b' },
      ],
      tokenIn: { denom: 't/c', amount: '1000' },
      minAmountOut: '7',
    });
    expect(hex(ammV1.MsgSwapExactIn.encode(msg).finish())).toBe(GOLDEN_MSG_SWAP_EXACT_IN);
    expect(ammV1.MsgSwapExactIn.decode(fromHex(GOLDEN_MSG_SWAP_EXACT_IN))).toEqual(msg);
  });

  it('MsgCreate encodes and decodes like Go (token metadata from another package)', () => {
    const msg = launchpadV1.MsgCreate.fromPartial({
      creator: 'creator',
      salt: new Uint8Array(32).fill(2),
      symbol: 'PUMP',
      name: 'Pump',
      metadata: { description: 'curve', website: 'https://pump.example' },
      devBuyQuote: '100000000',
      minTokensOut: '1',
    });
    expect(hex(launchpadV1.MsgCreate.encode(msg).finish())).toBe(GOLDEN_MSG_CREATE);
    expect(launchpadV1.MsgCreate.decode(fromHex(GOLDEN_MSG_CREATE))).toEqual(msg);
  });

  it('exports type URLs and event types of both packages', () => {
    expect(ammV1.typeUrls.MsgSwapExactIn).toBe('/degen.amm.v1.MsgSwapExactIn');
    expect(ammV1.eventTypes.EventSwap).toBe('degen.amm.v1.EventSwap');
    expect(launchpadV1.typeUrls.MsgBuy).toBe('/degen.launchpad.v1.MsgBuy');
    expect(launchpadV1.eventTypes.EventGraduated).toBe('degen.launchpad.v1.EventGraduated');
    expect(launchpadV1.TradeSide.TRADE_SIDE_SELL).toBe(2);
  });
});

describe('package index', () => {
  it('lists every Msg of the service with its type URL and codec', () => {
    const msgs = msgTypes(tokenProto('tx.proto'));
    expect(msgs).toContain('MsgCreateToken');
    expect(Object.keys(typeUrls)).toEqual(msgs);
    for (const [name, url] of Object.entries(typeUrls)) {
      expect(url).toBe(`/${PROTOBUF_PACKAGE}.${name}`);
      const codec = (tokenV1 as unknown as Record<string, { encode?: unknown }>)[name];
      expect(typeof codec?.encode).toBe('function');
    }
  });

  it('lists every typed event', () => {
    const events = parseEventTypes(tokenProto('events.proto'));
    expect(events.length).toBeGreaterThan(0);
    expect(Object.keys(eventTypes)).toEqual(events);
    expect(eventTypes.EventTokenCreated).toBe('degen.token.v1.EventTokenCreated');
  });

  it('finds client packages and skips depinject module configs', () => {
    const pkgs = findPackages(protoDir);
    expect(pkgs.map((p) => p.dir)).toContain('degen/token/v1');
    expect(pkgs.map((p) => p.dir)).not.toContain('degen/token/module/v1');
    const token = pkgs.find((p) => p.dir === 'degen/token/v1');
    expect(token && namespaceName(token)).toBe('tokenV1');
  });
});

// Same bytes as wireGoldenMsgMint / wireGoldenPhase in chain/x/nftlaunch/types/wire_test.go.
const GOLDEN_MSG_MINT =
  '0a066d696e746572120a636f6c6c656374696f6e180120032a2002020202020202020202020202020202020202020202020202020202020202022a200303030303030303030303030303030303030303030303030303030303030303';
const GOLDEN_PHASE =
  '0a09416c6c6f776c69737412060880fcdbca061a06088095dcca0622073130303030303028023220aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('P03 packages (nftlaunch, nftmarket, names)', () => {
  it('MsgMint encodes repeated proof bytes exactly like Go', () => {
    const msg = nftlaunchV1.MsgMint.fromPartial({
      minter: 'minter',
      collection: 'collection',
      phaseIndex: 1,
      quantity: 3,
      merkleProof: [new Uint8Array(32).fill(2), new Uint8Array(32).fill(3)],
    });
    expect(hex(nftlaunchV1.MsgMint.encode(msg).finish())).toBe(GOLDEN_MSG_MINT);
    expect(nftlaunchV1.MsgMint.decode(fromHex(GOLDEN_MSG_MINT))).toEqual(msg);
  });

  it('Phase keeps Timestamps, the optional end_time and the price string', () => {
    const phase = nftlaunchV1.Phase.decode(fromHex(GOLDEN_PHASE));
    expect(phase.name).toBe('Allowlist');
    expect(phase.startTime).toEqual({ seconds: '1767308800', nanos: 0 });
    expect(phase.endTime).toEqual({ seconds: '1767312000', nanos: 0 });
    expect(phase.price).toBe('1000000');
    expect(phase.perWalletLimit).toBe(2);
    expect(hex(phase.merkleRoot)).toBe('aa'.repeat(32));
    expect(hex(nftlaunchV1.Phase.encode(phase).finish())).toBe(GOLDEN_PHASE);
    // An open-ended phase has no end_time on the wire.
    const open = nftlaunchV1.Phase.decode(
      nftlaunchV1.Phase.encode({ ...phase, endTime: undefined }).finish(),
    );
    expect(open.endTime).toBeUndefined();
  });

  it('exports the new namespaces with type URLs and event types', () => {
    expect(nftlaunchV1.typeUrls.MsgMint).toBe('/degen.nftlaunch.v1.MsgMint');
    expect(nftlaunchV1.eventTypes.EventAdminMinted).toBe('degen.nftlaunch.v1.EventAdminMinted');
    expect(nftmarketV1.typeUrls.MsgAcceptCollectionOffer).toBe(
      '/degen.nftmarket.v1.MsgAcceptCollectionOffer',
    );
    expect(nftmarketV1.eventTypes.EventSale).toBe('degen.nftmarket.v1.EventSale');
    expect(namesV1.typeUrls.MsgRegister).toBe('/degen.names.v1.MsgRegister');
    expect(namesV1.eventTypes.EventPrimarySet).toBe('degen.names.v1.EventPrimarySet');
  });

  it('enums keep their proto names in JSON (no prefix stripping)', () => {
    expect(nftmarketV1.saleKindToJSON(nftmarketV1.SaleKind.SALE_KIND_COLLECTION_OFFER)).toBe(
      'SALE_KIND_COLLECTION_OFFER',
    );
    expect(namesV1.nameStatusToJSON(namesV1.NameStatus.NAME_STATUS_GRACE)).toBe(
      'NAME_STATUS_GRACE',
    );
  });

  it('names Params carry the grace period as a Duration', () => {
    const p = namesV1.Params.fromPartial({
      priceLen3: '5000000000',
      maxYears: 5,
      gracePeriod: { seconds: '2592000', nanos: 0 },
    });
    const back = namesV1.Params.decode(namesV1.Params.encode(p).finish());
    expect(back.gracePeriod).toEqual({ seconds: '2592000', nanos: 0 });
    expect(back.priceLen3).toBe('5000000000');
  });
});
