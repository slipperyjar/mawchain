/**
 * Netlify Function: OG card images of Scan, `/og/{tx|address|token}/{id}.png` (P09 §1).
 * Env: `DEGEN_ENV` (default testnet), optional `OG_FONTS_DIR`. Logic: `netlify/lib/og-image.ts`.
 */
import type { Config } from '@netlify/functions';
import { createOgHandler, defaultDeps } from '../lib/og-image.ts';

const handler = createOgHandler(defaultDeps());

export default (req: Request): Promise<Response> => handler(req);

export const config: Config = {
  path: '/og/*',
  method: 'GET',
};
