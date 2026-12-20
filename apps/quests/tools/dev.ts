/**
 * Local dev and preview of the quests app with its functions in the same process: Vite serves the
 * SPA on APP_PORTS.quests, and `/api/*` goes straight to the router the Netlify Function uses
 * (netlify/lib/router.ts), so dev needs no Netlify CLI. `--preview` serves the built `dist/`.
 *
 * Env: `apps/quests/.env` (see .env.example). SESSION_SECRET and INTERNAL_TOKEN must equal the
 * local API's (`services/api/.env`), otherwise sign-in does not carry over and checks answer 503.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createServer, preview, type Connect, type Plugin } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
// apps/quests/.env fills only what the process env does not set (the e2e runner passes its own).
if (existsSync(envFile))
  for (const [k, v] of Object.entries(parseEnv(readFileSync(envFile, 'utf8'))))
    if (process.env[k] === undefined) process.env[k] = v;
process.env['DEGEN_ENV'] ||= 'local';

const { depsFromEnv, handle } = await import('../netlify/lib/router.ts');
const { drainBadges } = await import('../netlify/lib/badges.ts');
const { missingBadges } = await import('../netlify/lib/env.ts');
const deps = depsFromEnv();

// Netlify runs netlify/functions/cron.ts every minute; locally a timer finishes queued badge mints.
if (missingBadges(deps.env).length === 0) {
  setInterval(() => {
    drainBadges(deps, deps.minter, { budgetMs: 10_000 }).catch((e: unknown) =>
      deps.log(`badge drain failed: ${e instanceof Error ? e.message : String(e)}`),
    );
  }, 15_000).unref();
}

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v !== undefined) headers.set(k, v);
  }
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const method = req.method ?? 'GET';
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : body,
  });
}

const middleware: Connect.NextHandleFunction = (req, res: ServerResponse, next) => {
  if (!req.url?.startsWith('/api/') && req.url !== '/api') return next();
  void (async () => {
    const response = await handle(
      await toRequest(req),
      { ip: req.socket.remoteAddress ?? '' },
      deps,
    );
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(Buffer.from(await response.arrayBuffer()));
  })().catch(next);
};

function functions(): Plugin {
  return {
    name: 'degen-quests-functions',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
if (process.argv.includes('--preview')) {
  // `--outDir .tmp/dist-e2e`: the e2e build (see package.json build:e2e)
  const i = process.argv.indexOf('--outDir');
  const outDir = i > 0 ? process.argv[i + 1] : undefined;
  const server = await preview({
    root,
    configFile,
    plugins: [functions()],
    ...(outDir ? { build: { outDir } } : {}),
  });
  server.printUrls();
} else {
  const server = await createServer({ root, configFile, plugins: [functions()] });
  await server.listen();
  server.printUrls();
}
