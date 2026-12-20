/**
 * DegenClient: chain reads over the Cosmos REST gateway (accounts, balances, txs, every degen
 * module query), simulate and broadcast for TxManager, adapters for names and the router, and a
 * lazily loaded CosmJS StargateClient for anything else. No signing here.
 */
import type { StargateClient } from '@cosmjs/stargate';
import type { DegenEnv } from '@degen/config';
import {
  ammV1,
  bridgeV1,
  launchpadV1,
  namesV1,
  nftlaunchV1,
  nftmarketV1,
  tokenV1,
} from '@degen/proto-ts';
import type { Address } from '@degen/types';
import { toBase64 } from './bytes.ts';
import { resolveNetwork, type Network } from './config.ts';
import { ApiError, TxError, parseChainError } from './errors.ts';
import { request, type FetchLike, type HttpOptions, type RequestOptions } from './http.ts';
import type { NameResolver } from './names.ts';
import type { PoolSnapshot, RouterParams, RouterSource } from './router.ts';
import type { Coin } from './types.ts';

export interface DegenClientOptions {
  network?: Network | DegenEnv;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/** A params query answered without params: the node is not a node of this chain (or the route moved). */
function missingParams(path: string): never {
  throw new ApiError(502, 'BAD_RESPONSE', `${path} returned no params`);
}

export interface AccountInfo {
  address: Address;
  accountNumber: string;
  sequence: string;
  /** base64 compressed secp256k1 key, null before the first tx */
  pubKey: string | null;
}

export interface TxEvent {
  type: string;
  attributes: Array<{ key: string; value: string }>;
}

export interface IndexedTxResult {
  hash: string;
  height: number;
  code: number;
  codespace: string;
  rawLog: string;
  gasUsed: number;
  gasWanted: number;
  events: TxEvent[];
  timestamp: string;
}

export interface BroadcastResult {
  txHash: string;
  code: number;
  codespace: string;
  rawLog: string;
}

/** gRPC code NOT_FOUND as returned by the gateway. */
const GRPC_NOT_FOUND = 5;

interface GatewayError {
  code?: number;
  message?: string;
}

type Q = RequestOptions['query'];

export class DegenClient {
  readonly network: Network;
  private readonly http: HttpOptions;
  private stargatePromise: Promise<StargateClient> | null = null;
  private paramsCache: { at: number; value: Promise<RouterParams> } | null = null;

  constructor(opts: DegenClientOptions = {}) {
    this.network = resolveNetwork(opts.network);
    this.http = { fetch: opts.fetch, timeoutMs: opts.timeoutMs ?? 15_000 };
  }

  /** GET a REST path; gateway errors become ApiError (`GRPC_<code>`). */
  async rest<T>(path: string, query?: Q, signal?: AbortSignal): Promise<T> {
    const res = await request(this.network.rest, path, { query, signal }, this.http);
    if (res.status >= 200 && res.status < 300) return res.body as T;
    throw this.toError(res.status, res.body);
  }

  /** Like `rest`, but NOT_FOUND → null. */
  async restOrNull<T>(path: string, query?: Q, signal?: AbortSignal): Promise<T | null> {
    try {
      return await this.rest<T>(path, query, signal);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.code === `GRPC_${GRPC_NOT_FOUND}`))
        return null;
      throw e;
    }
  }

  private toError(status: number, body: unknown): ApiError {
    const b = (body ?? {}) as GatewayError;
    return new ApiError(
      status,
      `GRPC_${b.code ?? 'UNKNOWN'}`,
      b.message ?? `REST request failed with HTTP ${status}`,
    );
  }

  // ------------------------------------------------------------ auth, bank, blocks

  async getAccount(address: Address): Promise<AccountInfo | null> {
    const r = await this.restOrNull<{ account: Record<string, unknown> }>(
      `/cosmos/auth/v1beta1/accounts/${address}`,
    );
    if (!r) return null;
    // BaseAccount, or a vesting/module account wrapping one.
    const a = (r.account.base_account ??
      (r.account.base_vesting_account as Record<string, unknown> | undefined)?.base_account ??
      r.account) as Record<string, unknown>;
    const pk = a.pub_key as { key?: string } | null | undefined;
    return {
      address: String(a.address ?? address),
      accountNumber: String(a.account_number ?? '0'),
      sequence: String(a.sequence ?? '0'),
      pubKey: pk?.key ?? null,
    };
  }

  async getBalance(address: Address, denom: string = this.network.denom.base): Promise<string> {
    const r = await this.rest<{ balance?: Coin }>(
      `/cosmos/bank/v1beta1/balances/${address}/by_denom`,
      { denom },
    );
    return r.balance?.amount ?? '0';
  }

  async getBalances(address: Address): Promise<Coin[]> {
    const out: Coin[] = [];
    let key: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await this.rest<{ balances: Coin[]; pagination?: { next_key?: string | null } }>(
        `/cosmos/bank/v1beta1/balances/${address}`,
        { 'pagination.limit': 200, 'pagination.key': key },
      );
      out.push(...r.balances);
      key = r.pagination?.next_key ?? undefined;
      if (!key) break;
    }
    return out;
  }

  async getLatestHeight(): Promise<number> {
    const r = await this.rest<{ block: { header: { height: string } } }>(
      '/cosmos/base/tendermint/v1beta1/blocks/latest',
    );
    return Number(r.block.header.height);
  }

  // ------------------------------------------------------------ txs

  /**
   * Gas estimate of signed (or empty-signature) tx bytes, plus the events the tx would emit
   * (`coin_spent` / `coin_received` drive the wallet's balance preview, P08). Failures throw TxError.
   */
  async simulate(
    txBytes: Uint8Array,
    modules: readonly string[] = [],
  ): Promise<{ gasUsed: number; gasWanted: number; events: TxEvent[] }> {
    const res = await request(
      this.network.rest,
      '/cosmos/tx/v1beta1/simulate',
      { method: 'POST', body: { tx_bytes: toBase64(txBytes) } },
      this.http,
    );
    if (res.status >= 200 && res.status < 300) {
      const body = res.body as {
        gas_info?: { gas_used?: string; gas_wanted?: string };
        result?: { events?: TxEvent[] };
      };
      const gi = body.gas_info ?? {};
      return {
        gasUsed: Number(gi.gas_used ?? 0),
        gasWanted: Number(gi.gas_wanted ?? 0),
        events: body.result?.events ?? [],
      };
    }
    const message =
      (res.body as GatewayError | null)?.message ?? `simulate failed with HTTP ${res.status}`;
    const known = parseChainError(message, modules);
    throw new TxError({
      codespace: known?.codespace ?? '',
      code: known?.code ?? 1,
      rawLog: message,
    });
  }

  /** BROADCAST_MODE_SYNC: returns after CheckTx. A non-zero code means the tx was rejected. */
  async broadcastSync(txBytes: Uint8Array): Promise<BroadcastResult> {
    const res = await request(
      this.network.rest,
      '/cosmos/tx/v1beta1/txs',
      { method: 'POST', body: { tx_bytes: toBase64(txBytes), mode: 'BROADCAST_MODE_SYNC' } },
      this.http,
    );
    if (res.status < 200 || res.status >= 300) throw this.toError(res.status, res.body);
    const r = (
      res.body as {
        tx_response: { txhash: string; code: number; codespace?: string; raw_log?: string };
      }
    ).tx_response;
    return {
      txHash: r.txhash,
      code: r.code ?? 0,
      codespace: r.codespace ?? '',
      rawLog: r.raw_log ?? '',
    };
  }

  /** An included tx, or null while it is not in a block yet. */
  async getTx(hash: string): Promise<IndexedTxResult | null> {
    const r = await this.restOrNull<{ tx_response: Record<string, unknown> }>(
      `/cosmos/tx/v1beta1/txs/${hash}`,
    );
    if (!r) return null;
    const t = r.tx_response;
    return {
      hash: String(t.txhash),
      height: Number(t.height),
      code: Number(t.code ?? 0),
      codespace: String(t.codespace ?? ''),
      rawLog: String(t.raw_log ?? ''),
      gasUsed: Number(t.gas_used ?? 0),
      gasWanted: Number(t.gas_wanted ?? 0),
      events: (t.events as TxEvent[] | undefined) ?? [],
      timestamp: String(t.timestamp ?? ''),
    };
  }

  // ------------------------------------------------------------ token

  async getTokenParams(): Promise<tokenV1.Params> {
    return (
      tokenV1.QueryParamsResponse.fromJSON(await this.rest('/degen/token/v1/params')).params ??
      missingParams('/degen/token/v1/params')
    );
  }

  /** Token by TA or denom (`t/{TA}`, `udegen` is not in x/token). */
  async getToken(id: string): Promise<tokenV1.Token | null> {
    const r = await this.restOrNull(`/degen/token/v1/tokens/${id}`);
    return r ? (tokenV1.QueryTokenResponse.fromJSON(r).token ?? null) : null;
  }

  async getTokensByCreator(creator: Address): Promise<tokenV1.Token[]> {
    return tokenV1.QueryTokensByCreatorResponse.fromJSON(
      await this.rest(`/degen/token/v1/creators/${creator}/tokens`),
    ).tokens;
  }

  // ------------------------------------------------------------ launchpad

  async getLaunchpadParams(): Promise<launchpadV1.Params> {
    return (
      launchpadV1.QueryParamsResponse.fromJSON(await this.rest('/degen/launchpad/v1/params'))
        .params ?? missingParams('/degen/launchpad/v1/params')
    );
  }

  /** Curve by TA or denom, or null when the token was not launched on the curve. */
  async getCurve(id: string): Promise<{ curve: launchpadV1.Curve; progressBps: number } | null> {
    const r = await this.restOrNull(`/degen/launchpad/v1/curves/${id}`);
    if (!r) return null;
    const q = launchpadV1.QueryCurveResponse.fromJSON(r);
    return q.curve ? { curve: q.curve, progressBps: q.progressBps } : null;
  }

  async getCurvesByCreator(creator: Address): Promise<launchpadV1.Curve[]> {
    return launchpadV1.QueryCurvesByCreatorResponse.fromJSON(
      await this.rest(`/degen/launchpad/v1/creators/${creator}/curves`),
    ).curves;
  }

  /** The chain's own buy quote (same math as `math.curve.quoteBuy`). */
  async quoteBuyOnChain(ta: string, quoteIn: string): Promise<launchpadV1.QueryQuoteBuyResponse> {
    return launchpadV1.QueryQuoteBuyResponse.fromJSON(
      await this.rest('/degen/launchpad/v1/quote/buy', { ta, quote_in: quoteIn }),
    );
  }

  async quoteSellOnChain(
    ta: string,
    tokensIn: string,
  ): Promise<launchpadV1.QueryQuoteSellResponse> {
    return launchpadV1.QueryQuoteSellResponse.fromJSON(
      await this.rest('/degen/launchpad/v1/quote/sell', { ta, tokens_in: tokensIn }),
    );
  }

  // ------------------------------------------------------------ amm

  async getAmmParams(): Promise<ammV1.Params> {
    return (
      ammV1.QueryParamsResponse.fromJSON(await this.rest('/degen/amm/v1/params')).params ??
      missingParams('/degen/amm/v1/params')
    );
  }

  async getPool(id: number | string): Promise<ammV1.Pool | null> {
    const r = await this.restOrNull(`/degen/amm/v1/pools/${id}`);
    return r ? (ammV1.QueryPoolResponse.fromJSON(r).pool ?? null) : null;
  }

  async getPools(limit = 200): Promise<ammV1.Pool[]> {
    return ammV1.QueryPoolsResponse.fromJSON(
      await this.rest('/degen/amm/v1/pools', { 'pagination.limit': limit }),
    ).pools;
  }

  async getPoolsByDenom(denom: string): Promise<ammV1.Pool[]> {
    return ammV1.QueryPoolsByDenomResponse.fromJSON(
      await this.rest('/degen/amm/v1/pools_by_denom', { denom, 'pagination.limit': 200 }),
    ).pools;
  }

  // ------------------------------------------------------------ names

  async getNamesParams(): Promise<namesV1.Params> {
    return (
      namesV1.QueryParamsResponse.fromJSON(await this.rest('/degen/names/v1/params')).params ??
      missingParams('/degen/names/v1/params')
    );
  }

  async resolveName(name: string): Promise<namesV1.QueryResolveResponse | null> {
    const r = await this.restOrNull(`/degen/names/v1/names/${encodeURIComponent(name)}`);
    return r ? namesV1.QueryResolveResponse.fromJSON(r) : null;
  }

  async reverseName(address: Address): Promise<namesV1.QueryReverseResponse | null> {
    const r = await this.restOrNull(`/degen/names/v1/reverse/${address}`);
    return r ? namesV1.QueryReverseResponse.fromJSON(r) : null;
  }

  async namesByOwner(owner: Address): Promise<namesV1.OwnedName[]> {
    return namesV1.QueryNamesByOwnerResponse.fromJSON(
      await this.rest(`/degen/names/v1/owners/${owner}/names`),
    ).names;
  }

  async namePrice(name: string, years: number): Promise<namesV1.QueryPriceResponse> {
    return namesV1.QueryPriceResponse.fromJSON(
      await this.rest(`/degen/names/v1/price/${encodeURIComponent(name)}/${years}`),
    );
  }

  /** NameResolver over the chain: only ACTIVE names resolve. */
  nameResolver(): NameResolver {
    return {
      resolve: async (name) => {
        const r = await this.resolveName(name);
        return r && r.status === namesV1.NameStatus.NAME_STATUS_ACTIVE && r.address
          ? r.address
          : null;
      },
      reverse: async (address) => {
        const r = await this.reverseName(address);
        return r?.name ? r.name : null;
      },
    };
  }

  // ------------------------------------------------------------ nft

  async getNftlaunchParams(): Promise<nftlaunchV1.Params> {
    return (
      nftlaunchV1.QueryParamsResponse.fromJSON(await this.rest('/degen/nftlaunch/v1/params'))
        .params ?? missingParams('/degen/nftlaunch/v1/params')
    );
  }

  async getCollection(address: string): Promise<nftlaunchV1.QueryCollectionResponse | null> {
    const r = await this.restOrNull(`/degen/nftlaunch/v1/collections/${address}`);
    return r ? nftlaunchV1.QueryCollectionResponse.fromJSON(r) : null;
  }

  async mintedBy(collection: string, phaseIndex: number, address: Address): Promise<number> {
    const r = nftlaunchV1.QueryMintedByResponse.fromJSON(
      await this.rest(
        `/degen/nftlaunch/v1/collections/${collection}/phases/${phaseIndex}/minted/${address}`,
      ),
    );
    return r.count;
  }

  async getNftmarketParams(): Promise<nftmarketV1.Params> {
    return (
      nftmarketV1.QueryParamsResponse.fromJSON(await this.rest('/degen/nftmarket/v1/params'))
        .params ?? missingParams('/degen/nftmarket/v1/params')
    );
  }

  async getListing(id: number | string): Promise<nftmarketV1.Listing | null> {
    const r = await this.restOrNull(`/degen/nftmarket/v1/listings/${id}`);
    return r ? (nftmarketV1.QueryListingResponse.fromJSON(r).listing ?? null) : null;
  }

  async getNftListing(collection: string, nftId: string): Promise<nftmarketV1.Listing | null> {
    const r = await this.restOrNull(
      `/degen/nftmarket/v1/collections/${collection}/nfts/${nftId}/listing`,
    );
    return r ? (nftmarketV1.QueryListingByNftResponse.fromJSON(r).listing ?? null) : null;
  }

  async getOffer(id: number | string): Promise<nftmarketV1.Offer | null> {
    const r = await this.restOrNull(`/degen/nftmarket/v1/offers/${id}`);
    return r ? (nftmarketV1.QueryOfferResponse.fromJSON(r).offer ?? null) : null;
  }

  // ------------------------------------------------------------ bridge

  async getBridgeParams(): Promise<bridgeV1.Params> {
    return (
      bridgeV1.QueryParamsResponse.fromJSON(await this.rest('/degen/bridge/v1/params')).params ??
      missingParams('/degen/bridge/v1/params')
    );
  }

  async getBridgeStatus(): Promise<bridgeV1.QueryStatusResponse> {
    return bridgeV1.QueryStatusResponse.fromJSON(await this.rest('/degen/bridge/v1/status'));
  }

  /** Rolling 24 h usage of a wrapped token (TA or `t/{TA}`); null when it is not a bridge asset. */
  async getBridgeLimits(ta: string): Promise<bridgeV1.QueryLimitsResponse | null> {
    const r = await this.restOrNull(`/degen/bridge/v1/limits/${encodeURIComponent(ta)}`);
    return r ? bridgeV1.QueryLimitsResponse.fromJSON(r) : null;
  }

  /** A withdrawal with its signatures and the payload attesters sign; null when the id is unknown. */
  async getBridgeOutbound(
    id: number | string | bigint,
  ): Promise<bridgeV1.QueryOutboundResponse | null> {
    const r = await this.restOrNull(`/degen/bridge/v1/outbound/${String(id)}`);
    return r ? bridgeV1.QueryOutboundResponse.fromJSON(r) : null;
  }

  /** A deposit as x/bridge sees it (votes, status); null before the first attester vote. */
  async getBridgeInbound(
    chain: string,
    originTxId: string,
    eventIndex: number,
  ): Promise<bridgeV1.QueryInboundResponse | null> {
    const r = await this.restOrNull(
      `/degen/bridge/v1/inbound/${encodeURIComponent(chain)}/${encodeURIComponent(originTxId)}/${eventIndex}`,
    );
    return r ? bridgeV1.QueryInboundResponse.fromJSON(r) : null;
  }

  /** Withdrawals to `chain` in one status (default REQUESTED), oldest first, every page. */
  async getBridgeOutboundsByStatus(
    chain: string,
    status: bridgeV1.OutboundStatus = bridgeV1.OutboundStatus.OUTBOUND_STATUS_REQUESTED,
    max = 1000,
  ): Promise<bridgeV1.Outbound[]> {
    const out: bridgeV1.Outbound[] = [];
    let key: string | undefined;
    do {
      const page = bridgeV1.QueryPendingOutboundResponse.fromJSON(
        await this.rest(`/degen/bridge/v1/chains/${encodeURIComponent(chain)}/outbound`, {
          status,
          'pagination.limit': 100,
          ...(key ? { 'pagination.key': key } : {}),
        }),
      );
      out.push(...page.outbounds);
      const next = page.pagination?.nextKey;
      key = next && next.length > 0 ? toBase64(next) : undefined;
    } while (key && out.length < max);
    return out;
  }

  // ------------------------------------------------------------ router

  /** Router params (launchpad fees and curve, amm protocol share and hops), cached for 60 s. */
  routerParams(): Promise<RouterParams> {
    if (this.paramsCache && Date.now() - this.paramsCache.at < 60_000)
      return this.paramsCache.value;
    const value = Promise.all([this.getLaunchpadParams(), this.getAmmParams()]).then(
      ([lp, ammP]) => ({
        curve: {
          totalSupply: lp.totalSupply,
          initialVirtualToken: lp.initialVirtualToken,
          initialRealToken: lp.initialRealToken,
          initialVirtualQuote: lp.initialVirtualQuote,
          tradeFeeBps: lp.tradeFeeBps,
          protocolShareBps: lp.protocolShareBps,
          creatorShareBps: lp.creatorShareBps,
          graduationFee: lp.graduationFee?.amount ?? '0',
          maxDevBuyBps: lp.maxDevBuyBps,
        },
        protocolShareBps: ammP.protocolFeeShareBps,
        maxHops: ammP.maxHops,
      }),
    );
    value.catch(() => (this.paramsCache = null));
    this.paramsCache = { at: Date.now(), value };
    return value;
  }

  /** RouterSource over the chain REST (fresh state on every quote, params cached). */
  routerSource(): RouterSource {
    const toPool = (p: ammV1.Pool): PoolSnapshot => ({
      id: Number(p.id),
      denom0: p.denom0,
      denom1: p.denom1,
      reserve0: p.reserve0,
      reserve1: p.reserve1,
      feeBps: p.feeBps,
    });
    return {
      getCurve: async (ta) => {
        const r = await this.getCurve(ta);
        if (!r) return null;
        const c = r.curve;
        return {
          ta: c.ta,
          vQuote: c.vQuote,
          vToken: c.vToken,
          rQuote: c.rQuote,
          rToken: c.rToken,
          initialRealToken: c.initialRealToken,
          complete: c.complete,
        };
      },
      getPoolsByDenom: async (denom) => (await this.getPoolsByDenom(denom)).map(toPool),
      getParams: () => this.routerParams(),
    };
  }

  // ------------------------------------------------------------ CosmJS

  /** CosmJS StargateClient over CometBFT RPC, loaded on first use (keeps the core bundle small). */
  stargate(): Promise<StargateClient> {
    this.stargatePromise ??= import('@cosmjs/stargate').then((m) =>
      m.StargateClient.connect(this.network.rpc),
    );
    return this.stargatePromise;
  }
}
