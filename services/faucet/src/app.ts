/**
 * Faucet HTTP API (02 §3.1) under `/api`: `POST /claim`, `GET /claim/:id`, `GET /status`,
 * `GET /me`; `/healthz` outside it. Every response is `no-store`. Unsafe requests need JSON and an
 * allowed `Origin` (CSRF, 02 §6). The client sends only the intent: the amount is decided here.
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import cors from '@fastify/cors';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import { z } from 'zod';
import { DENOM } from '@degen/config';
import { isAddress } from '@degen/sdk/address';
import { isModuleAddress, proxyTrust, type Logger, type Sql } from '@degen/service-shared';
import type { FaucetDenyReason, FaucetEligibility, FaucetStatus } from '@degen/types';
import { claimFromRow, getClaim, lastClaimOf, queueSize } from './db.ts';
import type { FaucetEnv } from './env.ts';
import { FaucetHttpError, REASON_TEXT, badRequest, deny, forbidden, notFound } from './errors.ts';
import type { AddressSignals, Identity } from './identity.ts';
import { LimitHit, globalRemaining, peekLimits, reserveClaim, type LimitRules } from './limits.ts';
import type { FaucetMetrics } from './metrics.ts';
import { isDry, roundDown, type FaucetState } from './sender.ts';
import type { Captcha } from './turnstile.ts';

export type App = FastifyInstance<Server, IncomingMessage, ServerResponse, FastifyBaseLogger>;

export interface AppDeps {
  sql: Sql;
  env: FaucetEnv;
  log: Logger;
  metrics: FaucetMetrics;
  identity: Identity;
  captcha: Captcha;
  state: FaucetState;
  isAllowedOrigin: (origin: string) => boolean;
  now?: () => number;
}

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ClaimBody = z.object({
  address: z.string().min(1).max(128),
  turnstileToken: z.string().max(2048).default(''),
});

const ageOk = (x: AddressSignals['x'], minDays: number, now: number) =>
  !!x && x.createdAt !== null && now - x.createdAt >= minDays * DAY;

export async function buildApp(d: AppDeps): Promise<App> {
  const { env, sql } = d;
  const now = () => d.now?.() ?? Date.now();
  const rules: LimitRules = {
    cooldownMs: env.cooldownMs,
    ipPerDay: env.ipPerDay,
    globalPerHour: env.globalPerHour,
  };

  const app: App = Fastify({
    logger: false,
    trustProxy: env.proxyHops > 0 ? proxyTrust(env.proxyHops) : false,
    bodyLimit: 8 * 1024,
    routerOptions: { ignoreTrailingSlash: true, maxParamLength: 100 },
  });

  await app.register(cors, {
    origin: (origin, cb) => cb(null, origin ? d.isAllowedOrigin(origin) : false),
    credentials: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['content-type'],
    maxAge: 600,
  });

  app.addHook('onRequest', async (req) => {
    if (req.method !== 'POST') return;
    // CSRF (02 §6): browsers always send Origin on unsafe requests; it must be ours.
    const origin = req.headers.origin;
    if (origin === undefined || !d.isAllowedOrigin(origin))
      throw forbidden('requests must come from an allowed origin');
    const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (type !== 'application/json') throw badRequest('content-type must be application/json');
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('cache-control', 'no-store');
    reply.header('vary', 'Origin, Cookie');
    return payload;
  });
  app.setErrorHandler((err: FastifyError, req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof FaucetHttpError) {
      if (err.retryAt !== null)
        reply.header('retry-after', String(Math.max(1, Math.ceil((err.retryAt - now()) / 1000))));
      return reply.code(err.status).send(err.body());
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      const code = err.statusCode === 404 ? 'NOT_FOUND' : 'BAD_REQUEST';
      return reply
        .code(err.statusCode)
        .send({ error: { code, reason: null, message: err.message, retryAt: null } });
    }
    d.log.error({ err: err.message, route: req.routeOptions.url }, 'unhandled faucet error');
    return reply.code(500).send({
      error: { code: 'INTERNAL', reason: null, message: 'internal error', retryAt: null },
    });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', reason: null, message: 'not found', retryAt: null } }),
  );

  /** Refusals that do not depend on who asks. */
  const serviceReasons = (): FaucetDenyReason[] => {
    const r: FaucetDenyReason[] = [];
    if (env.missing.length) r.push('NOT_CONFIGURED');
    if (env.paused) r.push('PAUSED');
    if (isDry(d.state, env)) r.push('DRY');
    return r;
  };

  const payoutFor = (s: AddressSignals) => {
    const bonus = s.hasPrimaryName || s.txCount > 0;
    return { bonus, amount: bonus ? env.amount * BigInt(env.bonusMultiplier) : env.amount };
  };

  // ---------------------------------------------------------------- GET /status
  app.get('/api/status', async (): Promise<FaucetStatus> => {
    const [queue, remaining] = await Promise.all([queueSize(sql), globalRemaining(sql, rules)]);
    const service = serviceReasons();
    return {
      enabled: service.length === 0,
      paused: env.paused,
      dry: isDry(d.state, env),
      faucetAddress: d.state.faucetAddress,
      balance: roundDown(d.state.balance ?? 0n).toString(),
      amount: env.amount.toString(),
      bonusMultiplier: env.bonusMultiplier,
      queue,
      cooldownHours: env.cooldownMs / 3_600_000,
      minXAgeDays: env.minXAgeDays,
      requireX: env.requireX,
      ipPerDay: env.ipPerDay,
      globalPerHour: env.globalPerHour,
      globalRemaining: remaining,
      turnstileSiteKey: env.turnstileSiteKey,
      mockX: env.mockX,
    };
  });

  // ---------------------------------------------------------------- GET /me
  app.get('/api/me', async (req): Promise<FaucetEligibility> => {
    const address = await d.identity.session(req.headers.cookie);
    if (!address)
      return {
        address: null,
        x: null,
        amount: env.amount.toString(),
        bonus: false,
        nextClaimAt: null,
        reasons: ['NO_SESSION', ...serviceReasons()],
        lastClaim: null,
      };
    const signals = await d.identity.signals(address);
    const { bonus, amount } = payoutFor(signals);
    const x = signals.x;
    const reasons: FaucetDenyReason[] = [];
    if (env.requireX && !x) reasons.push('X_NOT_LINKED');
    if (env.requireX && x && !ageOk(x, env.minXAgeDays, now())) reasons.push('X_TOO_NEW');
    const limits = await peekLimits(
      sql,
      rules,
      { xUserId: env.requireX ? (x?.id ?? null) : null, address, ip: req.ip },
      new Date(now()),
    );
    if (limits.hit) reasons.push(limits.hit.reason);
    reasons.push(...serviceReasons());
    const last = await lastClaimOf(sql, address);
    return {
      address,
      x: x
        ? { handle: x.handle, createdAt: x.createdAt, ageOk: ageOk(x, env.minXAgeDays, now()) }
        : null,
      amount: amount.toString(),
      bonus,
      nextClaimAt: limits.nextClaimAt,
      reasons,
      lastClaim: last ? claimFromRow(last) : null,
    };
  });

  // ---------------------------------------------------------------- GET /claim/:id
  app.get<{ Params: { id: string } }>('/api/claim/:id', async (req) => {
    if (!UUID.test(req.params.id)) throw notFound('claim not found');
    const row = await getClaim(sql, req.params.id.toLowerCase());
    if (!row) throw notFound('claim not found');
    return claimFromRow(row);
  });

  // ---------------------------------------------------------------- POST /claim
  app.post('/api/claim', async (req, reply) => {
    const refuse = (reason: FaucetDenyReason, message = REASON_TEXT[reason], retryAt?: number) => {
      d.metrics.claims.inc({ result: reason });
      return deny(reason, message, retryAt ?? null);
    };
    const parsed = ClaimBody.safeParse(req.body);
    if (!parsed.success) throw badRequest('body must be {address, turnstileToken}');
    const address = parsed.data.address.trim();
    if (!isAddress(address)) throw refuse('BAD_ADDRESS');
    if (isModuleAddress(address) || address === d.state.faucetAddress)
      throw refuse('BAD_ADDRESS', 'That address cannot receive from the faucet');

    if (env.missing.length)
      throw refuse(
        'NOT_CONFIGURED',
        `Faucet is not configured on this server (missing ${env.missing.join(', ')})`,
      );
    if (env.paused) throw refuse('PAUSED');

    const session = await d.identity.session(req.headers.cookie);
    if (!session) throw refuse('NO_SESSION');
    if (session !== address) throw refuse('SESSION_MISMATCH');

    const signals = await d.identity.signals(address);
    const x = signals.x;
    if (env.requireX && !x) throw refuse('X_NOT_LINKED');
    if (env.requireX && !ageOk(x, env.minXAgeDays, now()))
      throw refuse(
        'X_TOO_NEW',
        x?.createdAt === null
          ? 'X account age is unknown. Link it again'
          : `X account too new: it must be at least ${env.minXAgeDays} days old`,
      );
    const xUserId = env.requireX ? (x?.id ?? null) : null;
    const { bonus, amount } = payoutFor(signals);
    if (isDry(d.state, env)) throw refuse('DRY');

    // Fast refusal before spending the single-use captcha token.
    const who = { xUserId, address, ip: req.ip };
    const peek = await peekLimits(sql, rules, who, new Date(now()));
    if (peek.hit) throw refuse(peek.hit.reason, REASON_TEXT[peek.hit.reason], peek.hit.retryAt);

    const captcha = await d.captcha(parsed.data.turnstileToken, req.ip);
    if (!captcha.ok) {
      d.log.info({ codes: captcha.codes }, 'turnstile refused');
      throw refuse('CAPTCHA_FAILED');
    }

    try {
      const row = await reserveClaim(sql, rules, { ...who, amount, bonus }, new Date(now()));
      d.metrics.claims.inc({ result: 'accepted' });
      d.log.info(
        { claim: row.id, address, amount: amount.toString(), denom: DENOM.base, bonus },
        'claim queued',
      );
      return reply.code(202).send(claimFromRow(row));
    } catch (e) {
      if (e instanceof LimitHit) throw refuse(e.reason, REASON_TEXT[e.reason], e.retryAt);
      throw e;
    }
  });

  // ---------------------------------------------------------------- health
  app.get('/healthz', async (_req, reply) => {
    let db: 'ok' | 'down' = 'ok';
    try {
      await sql`select 1`;
    } catch {
      db = 'down';
    }
    const rpc = now() - d.state.balanceAt < 60_000 ? 'ok' : 'down';
    const body = { missingEnv: env.missing, db, rpc, sender: d.state.role };
    return reply.code(db === 'ok' ? 200 : 503).send(body);
  });

  return app;
}
