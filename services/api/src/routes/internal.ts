/**
 * Internal API (02 §12) for our own services (P09 faucet, P17 quests, moderation tooling):
 * `authorization: Bearer {INTERNAL_TOKEN}` (compared in constant time) AND a source IP from
 * `INTERNAL_ALLOWED_IPS` (IPs or CIDRs); with an empty list only private networks are allowed.
 * The moderation route `POST /internal/hidden` also needs a source from `INTERNAL_ADMIN_ALLOWED_IPS`
 * (private networks and loopback when empty): the quests functions run on serverless hosts without
 * fixed IPs, so `INTERNAL_ALLOWED_IPS` may be opened to the internet for the read-only checks
 * (P17 SETUP §3), and a leaked token must not be able to hide tokens and comments from there (P19
 * finding 004). Never cached, never rate-limited by the public limiter.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { forbidden, notConfigured, unauthorized } from '../errors.ts';
import { zAccount } from '../guards.ts';
import { ipAllowlist } from '../net.ts';
import { checkQuest, parseQuest, QUEST_TYPES } from '../quests.ts';
import { isRevoked } from '../session.ts';
import { HIDE_KINDS, setHidden } from './admin.ts';

export { ipAllowlist };

const digest = (s: string) => createHash('sha256').update(s).digest();

export async function internalRoutes(app: App, d: Deps): Promise<void> {
  const allowed = ipAllowlist(d.env.internalAllowedIps);
  const adminAllowed = ipAllowlist(d.env.internalAdminAllowedIps);
  const want = d.env.internalToken ? digest(d.env.internalToken) : null;
  const guard = async (req: FastifyRequest, admin = false) => {
    if (!want) throw notConfigured('Internal API', ['INTERNAL_TOKEN']);
    if (!allowed(req.ip)) throw forbidden('internal API: source address is not allowed');
    if (admin && !adminAllowed(req.ip))
      throw forbidden('internal moderation: source address is not allowed');
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    // hash both sides so the comparison is constant-time regardless of length
    if (!m?.[1] || !timingSafeEqual(digest(m[1]), want))
      throw unauthorized('internal API: bad token');
  };
  const internal = { tags: ['internal'], security: [{ internal: [] }] };

  app.get(
    '/internal/quests/check',
    {
      schema: {
        ...internal,
        description: `Quest types: ${QUEST_TYPES.join(', ')}. \`params\` is JSON (see services/api/README.md).`,
        querystring: z.object({
          address: zAccount,
          quest: z.string().max(32),
          params: z.string().max(2048).optional(),
        }),
        response: {
          200: z.object({
            done: z.boolean(),
            progress: z.number().int(),
            target: z.number().int(),
            evidence: z.array(z.string()),
          }),
        },
      },
    },
    async (req, reply) => {
      await guard(req);
      const { type, params } = parseQuest(req.query.quest, req.query.params);
      reply.header('cache-control', 'no-store');
      return checkQuest(d, req.query.address, type, params);
    },
  );

  // Sign-out revocation for services that check the session cookie themselves without our Redis
  // (the quests functions, P17): the signature goes in the body, never in a URL or a log line.
  app.post(
    '/internal/session/revoked',
    {
      schema: {
        ...internal,
        body: z.object({ sig: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
        response: { 200: z.object({ revoked: z.boolean() }) },
      },
    },
    async (req, reply) => {
      await guard(req);
      reply.header('cache-control', 'no-store');
      return { revoked: await isRevoked(d.redis, req.body.sig) };
    },
  );

  app.get(
    '/internal/address/:addr/meta',
    {
      schema: {
        ...internal,
        params: z.object({ addr: zAccount }),
        response: {
          200: z.object({
            firstSeen: z.number().nullable(),
            firstFunder: z.string().nullable(),
            txCount: z.number().int(),
            volumeQuote: z.string(),
            xLinked: z.boolean(),
            x: z
              .object({
                id: z.string(),
                handle: z.string(),
                createdAt: z.number().nullable(),
                followers: z.number().nullable(),
              })
              .nullable(),
            fundedCount: z.number().int(),
          }),
        },
      },
    },
    async (req, reply) => {
      await guard(req);
      const a = req.params.addr;
      const [r] = await d.sql<
        Array<{
          first_seen_at: Date | null;
          first_funder: string | null;
          tx_count: number | null;
          volume: string;
          x_user_id: string | null;
          handle: string | null;
          x_created_at: Date | null;
          followers: number | null;
          funded: number;
        }>
      >`
        select m.first_seen_at, m.first_funder, m.tx_count,
          (select coalesce(sum(quote_amount), 0)::text from trades where trader = ${a}) as volume,
          x.x_user_id, x.handle, x.x_created_at, x.followers,
          (select count(*)::int from address_meta f where f.first_funder = ${a}) as funded
        from (select ${a}::text as address) q
        left join address_meta m on m.address = q.address
        left join x_links x on x.address = q.address`;
      reply.header('cache-control', 'no-store');
      return {
        firstSeen: r?.first_seen_at ? r.first_seen_at.getTime() : null,
        firstFunder: r?.first_funder ?? null,
        txCount: r?.tx_count ?? 0,
        volumeQuote: r?.volume ?? '0',
        xLinked: !!r?.handle,
        x:
          r?.handle && r.x_user_id
            ? {
                id: r.x_user_id,
                handle: r.handle,
                createdAt: r.x_created_at ? r.x_created_at.getTime() : null,
                followers: r.followers,
              }
            : null,
        fundedCount: r?.funded ?? 0,
      };
    },
  );

  app.post(
    '/internal/hidden',
    {
      schema: {
        ...internal,
        description:
          'Bulk hide/unhide (moderation tooling). Logged with `moderator` = the given operator label. Source must also be in `INTERNAL_ADMIN_ALLOWED_IPS` (private networks when empty).',
        body: z.object({
          operator: z.string().min(1).max(64),
          hide: z.boolean().default(true),
          items: z
            .array(
              z.object({
                kind: z.enum(HIDE_KINDS),
                id: z.string().max(128),
                reason: z.string().max(280).nullable().optional(),
              }),
            )
            .min(1)
            .max(500),
        }),
        response: { 200: z.object({ ok: z.literal(true), changed: z.number().int() }) },
      },
    },
    async (req) => {
      await guard(req, true);
      const changed = await setHidden(
        d,
        `internal:${req.body.operator}`,
        req.body.items,
        req.body.hide,
        'internal',
      );
      return { ok: true as const, changed };
    },
  );
}
