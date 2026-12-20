/**
 * Fastify app (P06 §4): every route of 02 §3 under `/v1`, zod schemas for params and responses
 * (validated before sending; the same schemas build `/v1/openapi.json`), CORS + Origin-based CSRF,
 * Redis rate limits, `cache-control` per 02 §1.8, gzip/br, ETag, `{error:{code,message}}` bodies.
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import compress from '@fastify/compress';
import cors from '@fastify/cors';
import etag from '@fastify/etag';
import multipart from '@fastify/multipart';
import swagger from '@fastify/swagger';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { BRAND } from '@degen/config';
import { BadCursorError } from '@degen/service-shared';
import type { Deps } from './context.ts';
import { ApiError, forbidden, badRequest } from './errors.ts';
import { health } from './health.ts';
import { proxyTrust } from './net.ts';
import { hit, publicLimits } from './rate-limit.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { explorerRoutes } from './routes/explorer.ts';
import { internalRoutes } from './routes/internal.ts';
import { contentTypeOf, isMediaKey } from './media.ts';
import { collectionMediaRoutes, mediaRoutes } from './routes/media.ts';
import { meRoutes } from './routes/me.ts';
import { nftRoutes } from './routes/nft.ts';
import { socialRoutes } from './routes/social.ts';
import { tokenRoutes } from './routes/tokens.ts';
import { walletRoutes } from './routes/wallets.ts';

export type App = FastifyInstance<
  Server,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

const UNSAFE = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
/** Routes that skip the public rate limit (service-to-service and probes). */
const NO_RATE_LIMIT = /^\/(healthz|metrics|v1\/internal\/)/;

export async function buildApp(d: Deps): Promise<App> {
  const limits = publicLimits(d.env.rateLimit);
  const app = Fastify({
    logger: false,
    // req.ip: TRUST_PROXY hops from the right of X-Forwarded-For, peer must be private (net.ts)
    trustProxy: d.env.proxyHops > 0 ? proxyTrust(d.env.proxyHops) : false,
    bodyLimit: 64 * 1024,
    routerOptions: { ignoreTrailingSlash: true, maxParamLength: 200 },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(
    d.env.validateResponses ? serializerCompiler : () => (data: unknown) => JSON.stringify(data),
  );

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: `${BRAND.name} Indexer API`,
        version: '1.0.0',
        description:
          'Public REST API of the testnet indexer (02 §3). Amounts are integer strings in base units, prices and quote values are decimal strings in DEGEN, time is Unix ms. Errors: `{"error":{"code","message"}}`. Testnet: tokens have no value.',
      },
      servers: [{ url: d.env.publicUrl }],
      components: {
        securitySchemes: {
          session: { type: 'apiKey', in: 'cookie', name: 'degen_session' },
          internal: { type: 'http', scheme: 'bearer' },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(cors, {
    origin: (origin, cb) => cb(null, origin ? d.isAllowedOrigin(origin) : false),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type'],
    maxAge: 600,
  });
  await app.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'] });
  await app.register(etag, { weak: true });
  await app.register(multipart, {
    limits: { fileSize: 4 * 1024 * 1024 + 1, files: 1, fields: 4, parts: 6 },
  });

  // ---------------------------------------------------------------- hooks
  app.addHook('onRequest', async (req) => {
    (req as FastifyRequest & { t0?: number }).t0 = performance.now();
    const path = req.url.split('?')[0] ?? '';
    // A WS replica (API_ROLE=ws) answers only its probe: REST lives on the rest replicas.
    if (d.env.role === 'ws' && path !== '/healthz') {
      throw new ApiError(404, 'NOT_FOUND', 'this replica serves only the WebSocket hub /v1/ws');
    }
    if (req.method === 'OPTIONS') return;
    if (!NO_RATE_LIMIT.test(path)) await hit(d.redis, 'ip', req.ip, limits);
    if (UNSAFE.has(req.method)) {
      // CSRF (02 §6): browsers always send Origin on unsafe requests; it must be ours.
      const origin = req.headers.origin;
      if (origin !== undefined && !d.isAllowedOrigin(origin))
        throw forbidden('origin is not allowed');
      if (origin === undefined && req.headers.cookie && !path.startsWith('/v1/internal/'))
        throw forbidden('requests with a session must come from an allowed origin');
      const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      const hasBody =
        Number(req.headers['content-length'] ?? 0) > 0 ||
        req.headers['transfer-encoding'] !== undefined;
      const multipartOk = path === '/v1/media' && type === 'multipart/form-data';
      if (hasBody && type !== 'application/json' && !multipartOk)
        throw badRequest('content-type must be application/json');
    }
  });
  app.addHook('onSend', async (req, reply, payload) => {
    if (!reply.hasHeader('cache-control')) {
      const authed =
        (req as FastifyRequest & { authed?: boolean }).authed === true ||
        req.headers.cookie !== undefined;
      if (req.method !== 'GET' || reply.statusCode >= 400 || (authed && isPersonal(req.url)))
        reply.header('cache-control', 'no-store');
      else reply.header('cache-control', `public, max-age=${maxAgeOf(req.url)}`);
    }
    if (
      reply.hasHeader('cache-control') &&
      String(reply.getHeader('cache-control')).includes('no-store')
    )
      reply.header('vary', 'Origin, Cookie');
    return payload;
  });
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url ?? 'unknown';
    const t0 = (req as FastifyRequest & { t0?: number }).t0 ?? performance.now();
    d.metrics.requests.inc({ route, method: req.method, status: String(reply.statusCode) });
    d.metrics.latency.observe({ route }, performance.now() - t0);
  });

  app.setErrorHandler((err: FastifyError, req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof ApiError) {
      if (err.retryAfter) reply.header('retry-after', String(err.retryAfter));
      return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof BadCursorError)
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'cursor is invalid' } });
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const where = first?.instancePath
        ? `${err.validationContext ?? 'request'}${first.instancePath.replace(/\//g, '.')}`
        : (err.validationContext ?? 'request');
      return reply.code(400).send({
        error: { code: 'BAD_REQUEST', message: `${where}: ${first?.message ?? 'invalid'}` },
      });
    }
    if (isResponseSerializationError(err)) {
      d.log.error(
        { route: req.routeOptions.url, err: err.cause?.issues?.slice(0, 5) },
        'response failed its schema',
      );
      return reply
        .code(500)
        .send({ error: { code: 'INTERNAL', message: 'response failed validation' } });
    }
    const status = err.statusCode ?? 500;
    if (status === 413)
      return reply
        .code(413)
        .send({ error: { code: 'BAD_REQUEST', message: 'request body is too large' } });
    if (status === 415)
      return reply
        .code(400)
        .send({ error: { code: 'BAD_REQUEST', message: 'content-type must be application/json' } });
    if (status >= 400 && status < 500)
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: err.message } });
    d.log.error({ route: req.routeOptions.url, err: err.stack }, 'request failed');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'internal error' } });
  });
  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({
      error: {
        code: 'NOT_FOUND',
        message: `no route for ${req.method} ${req.url.split('?')[0]}`,
      },
    }),
  );

  // ---------------------------------------------------------------- routes
  app.get('/healthz', { schema: { hide: true } }, async (_req, reply) => {
    const h = await health(d);
    return reply
      .code(h.db === 'ok' && h.redis === 'ok' ? 200 : 503)
      .header('cache-control', 'no-store')
      .send(h);
  });
  await app.register(
    async (v1) => {
      const api = v1.withTypeProvider<ZodTypeProvider>();
      api.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
      await explorerRoutes(api as unknown as App, d);
      await tokenRoutes(api as unknown as App, d);
      await walletRoutes(api as unknown as App, d);
      await nftRoutes(api as unknown as App, d);
      await socialRoutes(api as unknown as App, d);
      await meRoutes(api as unknown as App, d);
      await mediaRoutes(api as unknown as App, d);
      await collectionMediaRoutes(api as unknown as App, d);
      await authRoutes(api as unknown as App, d);
      await adminRoutes(api as unknown as App, d);
      await internalRoutes(api as unknown as App, d);
    },
    { prefix: '/v1' },
  );
  if (d.media?.get) {
    const store = d.media;
    // Local env without S3: serve uploaded files like the media CDN would.
    // Local env without S3: serve uploaded files like the media CDN would (images, and the P15
    // collection documents and allowlists, 02 §7).
    app.get('/media/*', { schema: { hide: true } }, async (req, reply) => {
      const key = `media/${(req.params as { '*': string })['*']}`;
      if (!isMediaKey(key)) throw new ApiError(404, 'NOT_FOUND', 'no such file');
      const body = await store.get?.(key);
      if (!body) throw new ApiError(404, 'NOT_FOUND', 'no such file');
      return reply
        .header('content-type', contentTypeOf(key))
        .header('cache-control', 'public, max-age=31536000, immutable')
        .send(body);
    });
  }
  return app;
}

/** Paths whose response depends on the session (never cached by shared caches). */
function isPersonal(url: string): boolean {
  return /^\/v1\/(me\/|auth\/|comments(\?|$)|admin\/)/.test(url);
}

/** 02 §1.8: public GETs are cacheable for 1–10 s. */
function maxAgeOf(url: string): number {
  if (/^\/v1\/(status|tokens\/[^/]+\/(trades|candles)|pulse|blocks|txs)/.test(url)) return 1;
  if (/^\/v1\/(validators|nft\/collections\/[^/]+\/traits|openapi\.json)/.test(url)) return 10;
  return 5;
}
