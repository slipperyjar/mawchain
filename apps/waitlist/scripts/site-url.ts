/**
 * The Worker's deploy settings as the build sees them: `wrangler.jsonc` is the one place that says
 * where the site is served, so the pages (canonical and OG URLs, robots.txt, sitemap.xml) and the
 * Worker (cookies, CSRF, the X callback) cannot name different hosts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser';
import type { DegenEnv } from '@degen/config';

const CONFIG = fileURLToPath(new URL('../wrangler.jsonc', import.meta.url));

export interface WorkerDeploy {
  /** `vars.SITE_URL`, trimmed; null when empty */
  siteUrl: string | null;
  /** `vars.DEGEN_ENV`; the Worker's default is testnet */
  env: string;
  /** `routes[].pattern` of the custom domains */
  customDomains: string[];
  workersDev: boolean;
}

export function readWorkerDeploy(path = CONFIG): WorkerDeploy {
  const errors: ParseError[] = [];
  const raw = parse(readFileSync(path, 'utf8'), errors, { allowTrailingComma: true }) as {
    vars?: Record<string, unknown>;
    routes?: { pattern?: unknown; custom_domain?: unknown }[];
    workers_dev?: unknown;
  } | null;
  if (errors.length || !raw) {
    const what = errors.map((e) => `${printParseErrorCode(e.error)} at ${e.offset}`).join(', ');
    throw new Error(`${path}: not valid JSONC (${what || 'empty'})`);
  }
  const site = typeof raw.vars?.SITE_URL === 'string' ? raw.vars.SITE_URL.trim() : '';
  const env = typeof raw.vars?.DEGEN_ENV === 'string' ? raw.vars.DEGEN_ENV.trim() : '';
  return {
    siteUrl: site || null,
    env: env || 'testnet',
    customDomains: (raw.routes ?? [])
      .filter((r) => r.custom_domain === true && typeof r.pattern === 'string')
      .map((r) => r.pattern as string),
    workersDev: raw.workers_dev !== false,
  };
}

/**
 * The origin a build for `env` should print: `WAITLIST_SITE_URL` when set, else the deployed
 * Worker's `SITE_URL` when the build is for the network the Worker runs on, else null (the
 * `APP_URLS` default of `siteOrigin`).
 */
export function buildSiteUrl(env: DegenEnv, override: string | undefined): string | null {
  if (override?.trim()) return override.trim();
  const worker = readWorkerDeploy();
  return worker.env === env ? worker.siteUrl : null;
}
