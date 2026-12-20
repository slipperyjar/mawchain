/**
 * Cloudflare Worker of the pre-launch site: `/api/*` is answered here (wrangler.jsonc routes only
 * those paths to the Worker first); every other path is a prerendered static asset. A daily cron
 * prunes finished rate-limit windows.
 */
import type { Env } from './env.ts';
import { handleApi } from './router.ts';
import { prune } from './store.ts';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handleApi(request, env);
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  },

  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (env.DB) await prune(env.DB, Date.now());
  },
};
