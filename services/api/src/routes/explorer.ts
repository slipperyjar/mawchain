/** Status, search, blocks, txs, validators, names (02 §3). */
import { z } from 'zod';
import { addressKind } from '@degen/sdk/address';
import { TLD, cleanText, fromEmojiAddress, looksLikeEmojiAddress } from '@degen/sdk/core';
import type * as T from '@degen/types';
import {
  KEYS,
  blockFromRow,
  blockSelect,
  decodeCursor,
  nameFromRow,
  normAmount,
  toPage,
  txFromRow,
  type BlockRow,
  type NameRow,
  type TxRow,
} from '@degen/service-shared';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import { namesGraceMs } from '../chain-params.ts';
import type { Deps } from '../context.ts';
import { notFound } from '../errors.ts';
import { zAccount, zCursor, zLimit } from '../guards.ts';
import { health } from '../health.ts';

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The search term of a typed query: cleaned, and an emoji address (02 §8.1) read as the `maw1…`
 * account it spells, so every app's search finds it. Emoji that do not form a valid emoji address
 * stay free text.
 */
export function searchTerm(raw: string): string {
  const q = cleanText(raw, 120).trim();
  if (!q || !looksLikeEmojiAddress(q)) return q;
  try {
    return fromEmojiAddress(q);
  } catch {
    return q;
  }
}

export async function explorerRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;

  // ---------------------------------------------------------------- status
  app.get(
    '/status',
    { schema: { tags: ['explorer'], response: { 200: S.NetworkStatusSchema } } },
    async () => {
      const [raw, h] = await Promise.all([
        d.redis.get(KEYS.statusLatest).catch(() => null),
        health(d),
      ]);
      let status: T.NetworkStatus;
      if (raw) status = JSON.parse(raw) as T.NetworkStatus;
      else {
        // Stats worker not running: the minimum from the DB.
        const [r] = await sql<
          Array<{ chain_id: string; height: number }>
        >`select chain_id, height from indexer_state where id = 1`;
        status = {
          chainId: r?.chain_id ?? d.env.chainId,
          height: r?.height ?? 0,
          blockTimeMs: 0,
          tps1m: 0,
          validators: 0,
          bondedPct: '0',
          indexerLagBlocks: h.indexerLagBlocks,
          paused: { bridge: false },
        };
      }
      return {
        ...status,
        indexerLagBlocks: Math.max(status.indexerLagBlocks, h.indexerLagBlocks),
        service: { missingEnv: h.missingEnv, db: h.db, redis: h.redis, rpc: h.rpc },
      };
    },
  );

  // ---------------------------------------------------------------- search
  app.get(
    '/search',
    {
      schema: {
        tags: ['explorer'],
        querystring: z.object({ q: z.string().max(200).default('') }),
        response: { 200: z.array(S.SearchResultSchema) },
      },
    },
    async (req) => {
      const q = searchTerm(req.query.q);
      if (!q) return [];
      const out: T.SearchResult[] = [];
      const kind = addressKind(q);
      if (kind === 'account') {
        const [n] = await sql<Array<{ name: string | null }>>`select primary_name(${q}) as name`;
        out.push({
          kind: 'address',
          id: q,
          label: q,
          sub: n?.name ? `${n.name}${TLD}` : null,
          image: null,
        });
      }
      if (kind === 'valoper')
        out.push({ kind: 'address', id: q, label: q, sub: 'validator', image: null });
      if (kind === 'ta') {
        const [t] = await sql<
          Array<{ ta: string; symbol: string; name: string; image: string | null }>
        >`
          select ta, symbol, name, image from tokens where ta = ${q}`;
        if (t)
          out.push({
            kind: 'token',
            id: t.ta,
            label: cleanText(t.symbol, 10),
            sub: cleanText(t.name, 64),
            image: t.image,
          });
        const [c] = await sql<
          Array<{ address: string; name: string; symbol: string; image: string | null }>
        >`
          select address, name, symbol, image from nft_collections where address = ${q}`;
        if (c)
          out.push({
            kind: 'collection',
            id: c.address,
            label: cleanText(c.name, 64),
            sub: cleanText(c.symbol, 10),
            image: c.image,
          });
      }
      if (/^[0-9a-fA-F]{64}$/.test(q)) {
        const [t] = await sql<
          Array<{ hash: string; height: number }>
        >`select hash, height from txs where hash = ${q.toUpperCase()}`;
        if (t)
          out.push({
            kind: 'tx',
            id: t.hash,
            label: t.hash,
            sub: `Block ${t.height}`,
            image: null,
          });
      }
      if (/^\d{1,15}$/.test(q)) {
        const n = Number(q);
        const [b] = await sql<
          Array<{ height: number; tx_count: number }>
        >`select height, tx_count from blocks where height = ${n}`;
        if (b)
          out.push({
            kind: 'block',
            id: String(b.height),
            label: `Block ${b.height}`,
            sub: `${b.tx_count} txs`,
            image: null,
          });
        const [p] = await sql<Array<{ id: number }>>`select id from pools where id = ${n}`;
        if (p)
          out.push({
            kind: 'pool',
            id: String(p.id),
            label: `Pool #${p.id}`,
            sub: null,
            image: null,
          });
      }
      const ql = q.toLowerCase();
      const name = ql.replace(/\.degen$/, '');
      if (/^[a-z0-9-]{1,20}$/.test(name)) {
        const names = await sql<Array<{ name: string; owner: string }>>`
          select name, owner from names where name like ${`${likeEscape(name)}%`} and expires_at > now()
          order by (name = ${name}) desc, length(name), name limit 5`;
        for (const n of names)
          out.push({
            kind: 'name',
            id: n.name,
            label: `${n.name}${TLD}`,
            sub: n.owner,
            image: null,
          });
      }
      if (kind === null) {
        const pat = `%${likeEscape(ql)}%`;
        const tokens = await sql<
          Array<{ ta: string; symbol: string; name: string; image: string | null }>
        >`
          select t.ta, t.symbol, t.name, t.image from tokens t left join token_stats s on s.ta = t.ta
          where (lower(t.symbol) like ${`${likeEscape(ql)}%`} or lower(t.name) like ${pat})
            and not exists (select 1 from hidden h where h.kind = 'token' and h.id = t.ta)
          order by (lower(t.symbol) = ${ql}) desc, coalesce(s.mcap, 0) desc limit 10`;
        for (const t of tokens)
          out.push({
            kind: 'token',
            id: t.ta,
            label: cleanText(t.symbol, 10),
            sub: cleanText(t.name, 64),
            image: t.image,
          });
        const cols = await sql<
          Array<{ address: string; name: string; symbol: string; image: string | null }>
        >`
          select c.address, c.name, c.symbol, c.image from nft_collections c
          where (lower(c.name) like ${pat} or lower(c.symbol) like ${`${likeEscape(ql)}%`})
            and not exists (select 1 from hidden h where h.kind = 'collection' and h.id = c.address)
          order by c.minted desc limit 5`;
        for (const c of cols)
          out.push({
            kind: 'collection',
            id: c.address,
            label: cleanText(c.name, 64),
            sub: cleanText(c.symbol, 10),
            image: c.image,
          });
      }
      return out.slice(0, 20);
    },
  );

  // ---------------------------------------------------------------- blocks, txs
  app.get(
    '/blocks',
    {
      schema: {
        tags: ['explorer'],
        querystring: z.object({ cursor: zCursor, limit: zLimit(50, 200) }),
        response: { 200: S.pageOf(S.BlockSummarySchema) },
      },
    },
    async (req) => {
      const c = decodeCursor<[number]>(req.query.cursor, ['n']);
      const rows = await sql<
        BlockRow[]
      >`${blockSelect(sql)} ${c ? sql`where b.height < ${c[0]}` : sql``}
        order by b.height desc limit ${req.query.limit + 1}`;
      return toPage(rows, req.query.limit, blockFromRow, (r) => [r.height]);
    },
  );

  const txSelect = sql`
    select t.hash, t.height, t.time, t.code, t.codespace, t.signer, t.fee::text as fee, t.gas_used, t.gas_wanted, t.memo, t.app,
      (select json_agg(json_build_object('typeUrl', m.type_url, 'summary', m.summary) order by m.idx)
         from tx_msgs m where m.tx_hash = t.hash) as msgs
    from txs t`;

  app.get(
    '/blocks/:height',
    {
      schema: {
        tags: ['explorer'],
        params: z.object({ height: z.coerce.number().int().min(1) }),
        response: { 200: S.BlockDetailSchema },
      },
    },
    async (req) => {
      const [b] = await sql<BlockRow[]>`${blockSelect(sql)} where b.height = ${req.params.height}`;
      if (!b) throw notFound('block not found');
      const txs = await sql<
        TxRow[]
      >`${txSelect} where t.height = ${req.params.height} order by t.idx`;
      return { ...blockFromRow(b), txs: txs.map(txFromRow) };
    },
  );

  app.get(
    '/txs/:hash',
    {
      schema: {
        tags: ['explorer'],
        params: z.object({
          hash: z.string().regex(/^[0-9a-fA-F]{64}$/, 'tx hash is 64 hex characters'),
        }),
        response: { 200: S.TxDetailSchema },
      },
    },
    async (req) => {
      const hash = req.params.hash.toUpperCase();
      const [t] = await sql<Array<TxRow & { idx: number; raw_log: string }>>`
        select x.*, t.idx, t.raw_log from (${txSelect} where t.hash = ${hash}) x join txs t on t.hash = x.hash`;
      if (!t) throw notFound('tx not found');
      const events = await sql<
        Array<{ type: string; event_index: number; attrs: Record<string, unknown> }>
      >`
        select type, event_index, attrs from events_raw where height = ${t.height} and tx_index = ${t.idx} order by event_index`;
      return {
        ...txFromRow(t),
        // [] once the events_raw partition passed retention (30 days)
        events: events.map((e) => ({ type: e.type, index: e.event_index, attributes: e.attrs })),
        rawLog: cleanText(t.raw_log, 4000),
      };
    },
  );

  app.get(
    '/txs',
    {
      schema: {
        tags: ['explorer'],
        querystring: z.object({
          address: z.string().optional(),
          cursor: zCursor,
          limit: zLimit(50, 200),
        }),
        response: { 200: S.pageOf(S.TxSummarySchema) },
      },
    },
    async (req) => {
      const c = decodeCursor<[number, number]>(req.query.cursor, ['n', 'n']);
      const lim = req.query.limit + 1;
      const addr = req.query.address;
      if (addr !== undefined && addressKind(addr) === null) return { items: [], next: null };
      const rows = addr
        ? await sql<
            TxRow[]
          >`${txSelect} join tx_addresses a on a.hash = t.hash and a.address = ${addr}
            ${c ? sql`where (a.height, a.idx) < (${c[0]}, ${c[1]})` : sql``}
            order by a.height desc, a.idx desc limit ${lim}`
        : await sql<
            TxRow[]
          >`${txSelect} ${c ? sql`where (t.height, t.idx) < (${c[0]}, ${c[1]})` : sql``}
            order by t.height desc, t.idx desc limit ${lim}`;
      return toPage(rows as Array<TxRow & { idx?: number }>, req.query.limit, txFromRow, (r) => [
        r.height,
        (r as TxRow & { idx: number }).idx,
      ]);
    },
  );

  // ---------------------------------------------------------------- validators
  app.get(
    '/validators',
    { schema: { tags: ['explorer'], response: { 200: z.array(S.ValidatorInfoSchema) } } },
    async () => {
      const [h] = await sql<
        Array<{ height: number }>
      >`select height from indexer_state where id = 1`;
      const bucket = Math.floor(Math.max(0, (h?.height ?? 1) - 1) / 100);
      const from = Math.max(0, bucket - 99); // 100 buckets × 100 blocks = 10 000 blocks
      const rows = await sql<
        Array<{
          operator: string;
          moniker: string;
          voting_power: string;
          commission_bps: number;
          jailed: boolean;
          status: T.ValidatorInfo['status'];
          website: string | null;
          signed: number;
          total: number;
        }>
      >`
      with total as (select coalesce(sum(signed), 0)::int as n from validator_signing where cons_address = '*' and bucket >= ${from})
      select v.operator, v.moniker, v.voting_power::text, v.commission_bps, v.jailed, v.status, v.website,
        coalesce((select sum(s.signed) from validator_signing s where s.cons_address = v.cons_address and s.bucket >= ${from}), 0)::int as signed,
        (select n from total) as total
      from validators v order by v.voting_power desc, v.operator`;
      return rows.map((r) => ({
        operator: r.operator,
        moniker: cleanText(r.moniker, 70) || r.operator,
        votingPower: normAmount(r.voting_power),
        commissionBps: r.commission_bps,
        uptimePct:
          r.total > 0 ? ((Math.min(r.signed, r.total) * 10000) / r.total / 100).toFixed(2) : '0',
        jailed: r.jailed,
        status: r.status,
        website: r.website && /^https:\/\/[\x21-\x7e]{1,200}$/.test(r.website) ? r.website : null,
      }));
    },
  );

  // ---------------------------------------------------------------- names
  const nameSelect = sql`
    select n.name, n.owner, n.expires_at, n.records,
      (select p.address from name_primary p where p.name = n.name and p.address = n.owner and n.expires_at > now()) as primary_for
    from names n`;

  app.get(
    '/names/reverse/:addr',
    {
      schema: {
        tags: ['names'],
        params: z.object({ addr: zAccount }),
        response: { 200: S.NameRecordSchema.nullable() },
      },
    },
    async (req) => {
      const [r] = await sql<
        NameRow[]
      >`${nameSelect} where n.name = primary_name(${req.params.addr})`;
      return r ? nameFromRow(r, await namesGraceMs(d)) : null;
    },
  );
  app.get(
    '/names/owner/:addr',
    {
      schema: {
        tags: ['names'],
        params: z.object({ addr: zAccount }),
        response: { 200: z.array(S.NameRecordSchema) },
      },
    },
    async (req) => {
      const grace = await namesGraceMs(d);
      const rows = await sql<NameRow[]>`${nameSelect}
        where n.owner = ${req.params.addr} and n.expires_at > ${new Date(Date.now() - grace)} order by n.name`;
      return rows.map((r) => nameFromRow(r, grace));
    },
  );
  app.get(
    '/names/:name',
    {
      schema: {
        tags: ['names'],
        params: z.object({ name: z.string().max(40) }),
        response: { 200: S.NameRecordSchema },
      },
    },
    async (req) => {
      const name = decodeURIComponent(req.params.name)
        .toLowerCase()
        .replace(/\.degen$/, '');
      const grace = await namesGraceMs(d);
      const [r] = await sql<
        NameRow[]
      >`${nameSelect} where n.name = ${name} and n.expires_at > ${new Date(Date.now() - grace)}`;
      if (!r) throw notFound('name not found');
      return nameFromRow(r, grace);
    },
  );
}
