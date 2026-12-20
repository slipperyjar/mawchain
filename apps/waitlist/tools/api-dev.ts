/**
 * Vite dev-server plugin: serves `/api/*` with the real Worker router (worker/router.ts, loaded
 * through Vite so edits hot-reload) on a local D1 from wrangler's `getPlatformProxy`. State lives
 * in `.wrangler/state/v3`, the same place `pnpm db:migrate` and `pnpm preview` use; migrations are
 * applied on first request. Vars come from wrangler.jsonc and secrets from `.dev.vars`.
 */
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import type { D1Database, Env } from '../worker/env.ts';
import type { handleApi as HandleApi } from '../worker/router.ts';
import { migrate } from './d1.ts';

const CONFIG = fileURLToPath(new URL('../wrangler.jsonc', import.meta.url));

type Platform = { env: Env; dispose: () => Promise<void> };

async function readBody(req: IncomingMessage): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return new Uint8Array(Buffer.concat(chunks));
}

async function send(res: ServerResponse, r: Response): Promise<void> {
  res.statusCode = r.status;
  r.headers.forEach((v, k) => {
    if (k !== 'set-cookie') res.setHeader(k, v);
  });
  const cookies = r.headers.getSetCookie();
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await r.arrayBuffer()));
}

export function waitlistApiDev(opts: { port: number }): Plugin {
  let platform: Promise<Platform> | null = null;
  const boot = (): Promise<Platform> => {
    platform ??= (async () => {
      const { getPlatformProxy } = await import('wrangler');
      const proxy = await getPlatformProxy<Record<string, unknown>>({ configPath: CONFIG });
      const db = proxy.env.DB as D1Database;
      const applied = await migrate(db);
      if (applied.length) console.log(`[waitlist api] applied ${applied.join(', ')}`);
      const env = {
        ...(proxy.env as unknown as Env),
        DEGEN_ENV: 'local',
        SITE_URL: `http://localhost:${opts.port}`,
      } as Env;
      return { env, dispose: () => proxy.dispose() };
    })();
    return platform;
  };
  const middleware =
    (load: () => Promise<{ handleApi: typeof HandleApi }>) =>
    (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      if (!req.url?.startsWith('/api/') && req.url !== '/api') return next();
      void (async () => {
        try {
          const { env } = await boot();
          const { handleApi } = await load();
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(', '));
          }
          const request = new Request(`http://localhost:${opts.port}${req.url}`, {
            method: req.method,
            headers,
            body: await readBody(req),
          });
          await send(res, await handleApi(request, env, { fetch, now: () => Date.now() }));
        } catch (e) {
          console.error('[waitlist api]', e);
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify({
              error: { code: 'INTERNAL', reason: null, message: 'dev API failed', retryAt: null },
            }),
          );
        }
      })();
    };
  const dispose = () => void platform?.then((p) => p.dispose());
  return {
    name: 'waitlist-api-dev',
    configureServer(server: ViteDevServer) {
      server.httpServer?.once('close', dispose);
      // through Vite's module graph, so edits to worker/ apply without a restart
      server.middlewares.use(
        middleware(
          async () =>
            (await server.ssrLoadModule('/worker/router.ts')) as { handleApi: typeof HandleApi },
        ),
      );
    },
    configurePreviewServer(server) {
      server.httpServer?.once('close', dispose);
      // the config bundle cannot load workspace TS through Node, so tsx compiles the router here
      const router = new URL('../worker/router.ts', import.meta.url).href;
      server.middlewares.use(
        middleware(async () => {
          const { tsImport } = await import('tsx/esm/api');
          return (await tsImport(router, import.meta.url)) as { handleApi: typeof HandleApi };
        }),
      );
    },
  };
}
