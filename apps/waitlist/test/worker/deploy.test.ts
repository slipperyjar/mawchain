/**
 * The deploy settings in wrangler.jsonc: one public host. X sign-in works only on the origin the
 * Worker calls its own (cookies, CSRF, the registered X callback), so the custom domain, `SITE_URL`
 * and the build's canonical origin must agree, and no second host may serve the pages.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BRAND } from '@degen/config';
import { afterAll, describe, expect, it } from 'vitest';
import { buildSiteUrl, readWorkerDeploy } from '../../scripts/site-url.ts';

const tmp = mkdtempSync(join(tmpdir(), 'wl-deploy-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('wrangler.jsonc', () => {
  const d = readWorkerDeploy();

  it('serves the site on one host: the custom domain is SITE_URL and workers.dev is off', () => {
    expect(d.siteUrl).not.toBeNull();
    const site = new URL(d.siteUrl ?? '');
    expect(site.protocol).toBe('https:');
    expect(`${site.protocol}//${site.host}`).toBe(d.siteUrl);
    expect(d.customDomains).toEqual([site.host]);
    expect(d.workersDev).toBe(false);
  });

  it('the host belongs to the project domain from chain.json', () => {
    const host = new URL(d.siteUrl ?? '').host;
    expect(host === BRAND.domain || host.endsWith(`.${BRAND.domain}`)).toBe(true);
  });

  it('a testnet build prints the Worker origin unless WAITLIST_SITE_URL overrides it', () => {
    expect(d.env).toBe('testnet');
    expect(buildSiteUrl('testnet', undefined)).toBe(d.siteUrl);
    expect(buildSiteUrl('testnet', ' ')).toBe(d.siteUrl);
    expect(buildSiteUrl('testnet', 'https://other.example')).toBe('https://other.example');
    expect(buildSiteUrl('local', undefined)).toBeNull();
    expect(buildSiteUrl('devnet', undefined)).toBeNull();
  });

  it('reads comments and trailing commas, refuses a broken file', () => {
    const ok = join(tmp, 'ok.jsonc');
    writeFileSync(
      ok,
      `// c
      { "routes": [{ "pattern": "a.example", "custom_domain": true }, { "pattern": "b.example/*" },],
        /* block */ "vars": { "SITE_URL": " https://a.example ", }, }`,
    );
    expect(readWorkerDeploy(ok)).toEqual({
      siteUrl: 'https://a.example',
      env: 'testnet',
      customDomains: ['a.example'],
      workersDev: true,
    });
    const bad = join(tmp, 'bad.jsonc');
    writeFileSync(bad, '{ "vars": { "SITE_URL": }');
    expect(() => readWorkerDeploy(bad)).toThrow(/not valid JSONC/);
  });
});
