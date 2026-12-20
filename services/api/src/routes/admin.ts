/**
 * Moderation (02 §11): display layer only — the chain is not censored. Moderators are the
 * addresses in `MODERATORS`; every action is written to `moderation_log`. Hiding a token marks it
 * dirty so the stats worker drops it from Pulse and trending on its next tick.
 */
import { z } from 'zod';
import { addressKind } from '@degen/sdk/address';
import { KEYS, decodeCursor, toPage } from '@degen/service-shared';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { requireModerator, zCursor, zLimit } from '../guards.ts';

export const HIDE_KINDS = ['token', 'comment', 'collection', 'profile'] as const;
export type HideKind = (typeof HIDE_KINDS)[number];

/** Checks the id format of a moderation target. */
export function assertTarget(
  kind: HideKind | 'verify-token' | 'verify-collection',
  id: string,
): void {
  const ok =
    kind === 'comment'
      ? /^\d{1,18}$/.test(id)
      : kind === 'profile'
        ? addressKind(id) === 'account'
        : addressKind(id) === 'ta';
  if (!ok) throw badRequest(`id is not a valid ${kind.replace('verify-', '')} id`);
}

export interface HideItem {
  kind: HideKind;
  id: string;
  reason?: string | null;
}

/** Hides (or unhides) targets in one transaction and logs every change. Returns how many changed. */
export async function setHidden(
  d: Deps,
  moderator: string,
  items: readonly HideItem[],
  hide: boolean,
  source = 'admin',
): Promise<number> {
  for (const it of items) assertTarget(it.kind, it.id);
  let changed = 0;
  await d.sql.begin(async (tx) => {
    for (const it of items) {
      const reason = it.reason?.slice(0, 280) ?? null;
      const res = hide
        ? await tx`insert into hidden (kind, id, reason, by) values (${it.kind}, ${it.id}, ${reason}, ${moderator}) on conflict do nothing`
        : await tx`delete from hidden where kind = ${it.kind} and id = ${it.id}`;
      if (res.count === 0) continue;
      changed++;
      await tx`insert into moderation_log (moderator, action, kind, target_id, reason)
        values (${moderator}, ${hide ? 'hide' : 'unhide'}, ${it.kind}, ${it.id}, ${source === 'admin' ? reason : `${source}: ${reason ?? ''}`.trim()})`;
    }
  });
  const tokens = items.filter((i) => i.kind === 'token').map((i) => i.id);
  const collections = items.filter((i) => i.kind === 'collection').map((i) => i.id);
  if (tokens.length) await d.redis.sadd(KEYS.dirtyTokens, ...tokens);
  if (collections.length) await d.redis.sadd(KEYS.dirtyCollections, ...collections);
  return changed;
}

const zKind = z.enum(HIDE_KINDS);
const zReason = z.string().max(280).nullable().optional();

const LogEntry = z.object({
  id: z.string(),
  moderator: z.string(),
  action: z.string(),
  kind: z.string(),
  targetId: z.string(),
  reason: z.string().nullable(),
  createdAt: z.number(),
});
const ReportEntry = z.object({
  id: z.string(),
  reporter: z.string(),
  kind: z.string(),
  targetId: z.string(),
  reason: z.string(),
  note: z.string().nullable(),
  status: z.enum(['open', 'resolved']),
  createdAt: z.number(),
});

export async function adminRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;
  const mod = { tags: ['admin'], security: [{ session: [] }] };
  const ok = z.object({ ok: z.literal(true), changed: z.number().int() });

  app.post(
    '/admin/hide',
    {
      schema: {
        ...mod,
        body: z.object({ kind: zKind, id: z.string().max(128), reason: zReason }),
        response: { 200: ok },
      },
    },
    async (req) => {
      const s = await requireModerator(d, req);
      return { ok: true as const, changed: await setHidden(d, s.addr, [req.body], true) };
    },
  );

  app.post(
    '/admin/unhide',
    {
      schema: {
        ...mod,
        body: z.object({ kind: zKind, id: z.string().max(128), reason: zReason }),
        response: { 200: ok },
      },
    },
    async (req) => {
      const s = await requireModerator(d, req);
      return { ok: true as const, changed: await setHidden(d, s.addr, [req.body], false) };
    },
  );

  app.post(
    '/admin/verify',
    {
      schema: {
        ...mod,
        body: z.object({
          kind: z.enum(['token', 'collection']),
          id: z.string().max(128),
          verified: z.boolean().default(true),
        }),
        response: { 200: ok },
      },
    },
    async (req) => {
      const s = await requireModerator(d, req);
      const { kind, id, verified } = req.body;
      assertTarget(kind === 'token' ? 'verify-token' : 'verify-collection', id);
      const exists =
        kind === 'token'
          ? await sql`select 1 from tokens where ta = ${id}`
          : await sql`select 1 from nft_collections where address = ${id}`;
      if (exists.length === 0) throw notFound(`${kind} not found`);
      let changed = 0;
      await sql.begin(async (tx) => {
        const res = verified
          ? await tx`insert into verified (kind, id, by) values (${kind}, ${id}, ${s.addr}) on conflict do nothing`
          : await tx`delete from verified where kind = ${kind} and id = ${id}`;
        changed = res.count;
        if (changed > 0)
          await tx`insert into moderation_log (moderator, action, kind, target_id) values (${s.addr}, ${verified ? 'verify' : 'unverify'}, ${kind}, ${id})`;
      });
      if (kind === 'token') await d.redis.sadd(KEYS.dirtyTokens, id);
      else await d.redis.sadd(KEYS.dirtyCollections, id);
      return { ok: true as const, changed };
    },
  );

  app.delete(
    '/admin/comments/:id',
    {
      schema: {
        ...mod,
        params: z.object({ id: z.string().regex(/^\d{1,18}$/) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const s = await requireModerator(d, req);
      await sql.begin(async (tx) => {
        const res =
          await tx`update comments set deleted_at = now(), deleted_by = ${s.addr} where id = ${req.params.id} and deleted_at is null`;
        if (res.count === 0) {
          const [c] = await tx`select 1 from comments where id = ${req.params.id}`;
          if (!c) throw notFound('comment not found');
          return;
        }
        await tx`insert into moderation_log (moderator, action, kind, target_id) values (${s.addr}, 'delete', 'comment', ${req.params.id})`;
      });
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/admin/reports',
    {
      schema: {
        ...mod,
        querystring: z.object({
          status: z.enum(['open', 'resolved', 'all']).default('open'),
          cursor: zCursor,
          limit: zLimit(50, 200),
        }),
        response: { 200: S.pageOf(ReportEntry) },
      },
    },
    async (req) => {
      await requireModerator(d, req);
      const c = decodeCursor<[number]>(req.query.cursor, ['n']);
      const rows = await sql<
        Array<{
          id: number;
          reporter: string;
          kind: string;
          target_id: string;
          reason: string;
          note: string | null;
          status: 'open' | 'resolved';
          created_at: Date;
        }>
      >`
        select id, reporter, kind, target_id, reason, note, status, created_at from reports
        where true ${req.query.status === 'all' ? sql`` : sql`and status = ${req.query.status}`} ${c ? sql`and id < ${c[0]}` : sql``}
        order by id desc limit ${req.query.limit + 1}`;
      return toPage(
        rows,
        req.query.limit,
        (r) => ({
          id: String(r.id),
          reporter: r.reporter,
          kind: r.kind,
          targetId: r.target_id,
          reason: r.reason,
          note: r.note,
          status: r.status,
          createdAt: r.created_at.getTime(),
        }),
        (r) => [r.id],
      );
    },
  );

  app.post(
    '/admin/reports/:id/resolve',
    {
      schema: {
        ...mod,
        params: z.object({ id: z.string().regex(/^\d{1,18}$/) }),
        body: z.object({ note: zReason }).optional(),
        response: { 200: ok },
      },
    },
    async (req) => {
      const s = await requireModerator(d, req);
      let changed = 0;
      await sql.begin(async (tx) => {
        const [r] = await tx<Array<{ kind: string; target_id: string }>>`
          update reports set status = 'resolved' where id = ${req.params.id} and status = 'open' returning kind, target_id`;
        if (!r) {
          const [e] = await tx`select 1 from reports where id = ${req.params.id}`;
          if (!e) throw notFound('report not found');
          return;
        }
        changed = 1;
        await tx`insert into moderation_log (moderator, action, kind, target_id, reason)
          values (${s.addr}, 'resolve_report', ${r.kind}, ${r.target_id}, ${`report ${req.params.id}${req.body?.note ? `: ${req.body.note}` : ''}`})`;
      });
      return { ok: true as const, changed };
    },
  );

  app.get(
    '/admin/log',
    {
      schema: {
        ...mod,
        querystring: z.object({ cursor: zCursor, limit: zLimit(50, 200) }),
        response: { 200: S.pageOf(LogEntry) },
      },
    },
    async (req) => {
      await requireModerator(d, req);
      const c = decodeCursor<[number]>(req.query.cursor, ['n']);
      const rows = await sql<
        Array<{
          id: number;
          moderator: string;
          action: string;
          kind: string;
          target_id: string;
          reason: string | null;
          created_at: Date;
        }>
      >`
        select id, moderator, action, kind, target_id, reason, created_at from moderation_log
        where true ${c ? sql`and id < ${c[0]}` : sql``} order by id desc limit ${req.query.limit + 1}`;
      return toPage(
        rows,
        req.query.limit,
        (r) => ({
          id: String(r.id),
          moderator: r.moderator,
          action: r.action,
          kind: r.kind,
          targetId: r.target_id,
          reason: r.reason,
          createdAt: r.created_at.getTime(),
        }),
        (r) => [r.id],
      );
    },
  );
}
