/** Comments, likes, profiles, reports (02 §3, §11). User text is plain text, cleaned on write and read. */
import { z } from 'zod';
import { cleanText } from '@degen/sdk/core';
import type * as T from '@degen/types';
import { cleanMultiline, decodeCursor, toPage } from '@degen/service-shared';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { badRequest, forbidden, notFound, rateLimited } from '../errors.ts';
import { getSession, requireSession, zAccount, zCursor, zLimit, zTa } from '../guards.ts';
import { mediaShaOf } from '../media.ts';
import { hit } from '../rate-limit.ts';

interface CommentRow {
  id: number;
  ta: string;
  author: string;
  author_name: string | null;
  body: string;
  image_url: string | null;
  parent_id: number | null;
  likes: number;
  liked: boolean;
  created_at: Date;
}

const commentFromRow = (r: CommentRow): T.Comment => ({
  id: String(r.id),
  ta: r.ta,
  author: r.author,
  authorName: r.author_name,
  body: cleanMultiline(r.body, 500) ?? '',
  imageUrl: r.image_url,
  parentId: r.parent_id === null ? null : String(r.parent_id),
  likes: r.likes,
  likedByMe: r.liked,
  createdAt: r.created_at.getTime(),
});

export async function profileOf(d: Deps, address: string): Promise<T.Profile> {
  const [r] = await d.sql<
    Array<{
      name: string | null;
      display_name: string | null;
      bio: string | null;
      avatar: string | null;
      handle: string | null;
      linked_at: Date | null;
      created_tokens: number;
      joined_at: Date | null;
      hidden: boolean;
    }>
  >`
    select primary_name(${address}) as name, p.display_name, p.bio, p.avatar, x.handle, x.linked_at,
      (select count(*) from tokens t where t.creator = ${address})::int as created_tokens,
      coalesce(m.first_seen_at, p.created_at, x.linked_at) as joined_at,
      exists (select 1 from hidden h where h.kind = 'profile' and h.id = ${address}) as hidden
    from (select ${address}::text as address) a
    left join profiles p on p.address = a.address
    left join x_links x on x.address = a.address
    left join address_meta m on m.address = a.address`;
  const hidden = r?.hidden ?? false;
  return {
    address,
    name: r?.name ?? null,
    // moderation hides the user-written parts only (02 §11)
    displayName: hidden ? null : r?.display_name ? cleanText(r.display_name, 32) || null : null,
    bio: hidden ? null : cleanMultiline(r?.bio, 280),
    avatar: hidden ? null : (r?.avatar ?? null),
    x: r?.handle && r.linked_at ? { handle: r.handle, linkedAt: r.linked_at.getTime() } : null,
    createdTokens: r?.created_tokens ?? 0,
    joinedAt: r?.joined_at ? r.joined_at.getTime() : 0,
  };
}

export async function socialRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;
  const commentSelect = (me: string | null) => sql`
    select c.id, c.ta, c.author, primary_name(c.author) as author_name, c.body, c.image_url, c.parent_id, c.likes, c.created_at,
      ${me ? sql`exists (select 1 from comment_likes l where l.comment_id = c.id and l.address = ${me})` : sql`false`} as liked
    from comments c`;
  const visible = sql`c.deleted_at is null
    and not exists (select 1 from hidden h where h.kind = 'comment' and h.id = c.id::text)
    and not exists (select 1 from hidden h where h.kind = 'profile' and h.id = c.author)`;

  app.get(
    '/comments',
    {
      schema: {
        tags: ['social'],
        // `ta` (a token thread) or `author` (one address's comments across tokens, P11)
        querystring: z
          .object({
            ta: zTa.optional(),
            author: zAccount.optional(),
            cursor: zCursor,
            limit: zLimit(50, 200),
          })
          .refine((q) => q.ta !== undefined || q.author !== undefined, {
            message: 'ta or author is required',
          }),
        response: { 200: S.pageOf(S.CommentSchema) },
      },
    },
    async (req) => {
      const me = (await getSession(d, req))?.addr ?? null;
      const c = decodeCursor<[number]>(req.query.cursor, ['n']);
      const { ta, author } = req.query;
      const rows = await sql<CommentRow[]>`${commentSelect(me)}
        where ${visible} ${ta ? sql`and c.ta = ${ta}` : sql``} ${author ? sql`and c.author = ${author}` : sql``}
          ${c ? sql`and c.id < ${c[0]}` : sql``}
        order by c.id desc limit ${req.query.limit + 1}`;
      return toPage(rows, req.query.limit, commentFromRow, (r) => [r.id]);
    },
  );

  app.post(
    '/comments',
    {
      schema: {
        tags: ['social'],
        security: [{ session: [] }],
        body: z.object({
          ta: zTa,
          body: z.string().max(2000),
          imageUrl: z.string().max(512).nullable().optional(),
          parentId: z
            .string()
            .regex(/^\d{1,18}$/)
            .nullable()
            .optional(),
        }),
        response: { 200: S.CommentSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const text = cleanMultiline(req.body.body, 500);
      if (!text) throw badRequest('comment is empty');
      const [tok] = await sql<
        Array<{ ta: string }>
      >`select ta from tokens where ta = ${req.body.ta}`;
      if (!tok) throw notFound('token not found');
      const imageUrl = req.body.imageUrl ?? null;
      const sha = mediaShaOf(imageUrl, d.env.mediaBaseUrl);
      if (imageUrl !== null && !sha)
        throw badRequest('imageUrl must be an uploaded image (POST /media)');
      const parentId = req.body.parentId ?? null;
      if (parentId !== null) {
        const [p] = await sql<Array<{ id: number }>>`
          select id from comments where id = ${parentId} and ta = ${req.body.ta} and deleted_at is null`;
        if (!p) throw badRequest('parent comment not found');
      }
      // 02/P06: one comment per 10 s and 60 per hour per address
      const gate = await d.redis.set(`rl:comment:${s.addr}`, '1', 'PX', 10_000, 'NX');
      if (gate !== 'OK') throw rateLimited('one comment per 10 seconds', 10);
      await hit(d.redis, 'comment-h', s.addr, [{ windowMs: 3_600_000, max: 60 }]);
      const [row] = await sql<Array<{ id: number }>>`
        insert into comments (ta, author, body, image_url, parent_id) values (${req.body.ta}, ${s.addr}, ${text}, ${imageUrl}, ${parentId})
        returning id`;
      if (sha)
        await sql`update media set referenced_at = coalesce(referenced_at, now()) where sha256 = ${sha}`;
      const [c] = await sql<CommentRow[]>`${commentSelect(s.addr)} where c.id = ${row?.id ?? 0}`;
      return commentFromRow(c as CommentRow);
    },
  );

  app.post(
    '/comments/:id/like',
    {
      schema: {
        tags: ['social'],
        security: [{ session: [] }],
        params: z.object({ id: z.string().regex(/^\d{1,18}$/) }),
        response: { 200: S.CommentSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      await hit(d.redis, 'like', s.addr, [{ windowMs: 60_000, max: 120 }]);
      const id = req.params.id;
      await sql.begin(async (tx) => {
        const [c] = await tx<
          Array<{ id: number }>
        >`select id from comments where id = ${id} and deleted_at is null for update`;
        if (!c) throw notFound('comment not found');
        const ins =
          await tx`insert into comment_likes (comment_id, address) values (${id}, ${s.addr}) on conflict do nothing`;
        if (ins.count > 0) await tx`update comments set likes = likes + 1 where id = ${id}`;
      });
      const [c] = await sql<CommentRow[]>`${commentSelect(s.addr)} where c.id = ${id}`;
      return commentFromRow(c as CommentRow);
    },
  );

  app.delete(
    '/comments/:id',
    {
      schema: {
        tags: ['social'],
        security: [{ session: [] }],
        params: z.object({ id: z.string().regex(/^\d{1,18}$/) }),
      },
    },
    async (req, reply) => {
      const s = await requireSession(d, req);
      const [c] = await sql<
        Array<{ author: string }>
      >`select author from comments where id = ${req.params.id} and deleted_at is null`;
      if (!c) throw notFound('comment not found');
      const moderator = d.env.moderators.includes(s.addr);
      if (c.author !== s.addr && !moderator)
        throw forbidden('only the author or a moderator can delete a comment');
      await sql`update comments set deleted_at = now(), deleted_by = ${s.addr} where id = ${req.params.id}`;
      if (c.author !== s.addr)
        await sql`insert into moderation_log (moderator, action, kind, target_id) values (${s.addr}, 'delete', 'comment', ${req.params.id})`;
      return reply.code(204).send();
    },
  );

  // ---------------------------------------------------------------- profiles
  app.get(
    '/profiles/:addr',
    {
      schema: {
        tags: ['social'],
        params: z.object({ addr: zAccount }),
        response: { 200: S.ProfileSchema },
      },
    },
    async (req) => profileOf(d, req.params.addr),
  );

  app.put(
    '/profiles/me',
    {
      schema: {
        tags: ['social'],
        security: [{ session: [] }],
        body: z.object({
          // PUT replaces the whole profile: a missing field clears it
          displayName: z.string().max(128).nullable().optional(),
          bio: z.string().max(1000).nullable().optional(),
          avatar: z.string().max(512).nullable().optional(),
        }),
        response: { 200: S.ProfileSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      await hit(d.redis, 'profile', s.addr, [{ windowMs: 60_000, max: 10 }]);
      const displayName = req.body.displayName ? cleanText(req.body.displayName, 32) || null : null;
      const bio = cleanMultiline(req.body.bio, 280);
      const avatar = req.body.avatar ?? null;
      const sha = mediaShaOf(avatar, d.env.mediaBaseUrl);
      if (avatar !== null && !sha)
        throw badRequest('avatar must be an uploaded image (POST /media)');
      await sql`
        insert into profiles (address, display_name, bio, avatar) values (${s.addr}, ${displayName}, ${bio}, ${avatar})
        on conflict (address) do update set display_name = excluded.display_name, bio = excluded.bio, avatar = excluded.avatar, updated_at = now()`;
      if (sha)
        await sql`update media set referenced_at = coalesce(referenced_at, now()) where sha256 = ${sha}`;
      return profileOf(d, s.addr);
    },
  );

  // ---------------------------------------------------------------- reports
  app.post(
    '/reports',
    {
      schema: {
        tags: ['social'],
        security: [{ session: [] }],
        body: z.object({
          kind: z.enum(['token', 'comment', 'collection', 'profile']),
          id: z.string().min(1).max(128),
          reason: z.enum(['scam', 'nsfw', 'impersonation', 'spam', 'other']),
          note: z.string().max(1000).nullable().optional(),
        }),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      await hit(d.redis, 'report', s.addr, [{ windowMs: 3_600_000, max: 20 }]);
      await sql`insert into reports (reporter, kind, target_id, reason, note)
        values (${s.addr}, ${req.body.kind}, ${cleanText(req.body.id, 128)}, ${req.body.reason}, ${cleanMultiline(req.body.note, 500)})`;
      return { ok: true as const };
    },
  );
}
