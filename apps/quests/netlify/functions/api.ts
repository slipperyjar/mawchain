/**
 * Netlify Function: every `/api/*` route of the quests app (02 §3.2). Same origin as the app, so
 * the ecosystem session cookie (`Domain=.{DOMAIN}`) rides along. Env: apps/quests/.env.example.
 */
import type { Config, Context } from '@netlify/functions';
import { depsFromEnv, handle, type RouterDeps } from '../lib/router.ts';

let deps: RouterDeps | null = null;

export default async (req: Request, context: Context): Promise<Response> => {
  deps ??= depsFromEnv();
  return handle(
    req,
    { ip: context.ip ?? req.headers.get('x-nf-client-connection-ip') ?? '' },
    deps,
  );
};

export const config: Config = {
  path: '/api/*',
};
