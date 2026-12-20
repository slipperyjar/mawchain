import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND, ENDPOINTS, ENVS } from '@degen/config';
import {
  CONTENT_MATCHES,
  EXTENSION_CSP,
  OPTIONAL_HOSTS,
  WALLET_NAME,
  hostPermissions,
  matchPattern,
} from '../src/manifest.ts';
import { isExtensionPage } from '../src/sender.ts';
import { checkManifest, findProblems } from '../scripts/check-bundle.ts';

const readJson = (rel: string) =>
  JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as { version: string };

describe('manifest values', () => {
  it('follows the SDK version', () => {
    expect(readJson('../package.json').version).toBe(
      readJson('../../../packages/sdk/package.json').version,
    );
  });

  it('derives host permissions from @degen/config endpoints only', () => {
    const hosts = hostPermissions();
    for (const env of ENVS) {
      for (const url of [ENDPOINTS[env].rpc, ENDPOINTS[env].rest, ENDPOINTS[env].api]) {
        expect(hosts).toContain(matchPattern(url));
      }
    }
    expect(hosts).toContain(`https://${BRAND.domain}/*`);
    expect(hosts.every((h) => /^https?:\/\/[a-z0-9.-]+\/\*$/.test(h))).toBe(true);
    expect(hosts).not.toContain('<all_urls>');
  });

  it('builds match patterns without ports or paths', () => {
    expect(matchPattern('http://127.0.0.1:26657')).toBe('http://127.0.0.1/*');
    expect(matchPattern('ws://127.0.0.1:26657/websocket')).toBe('http://127.0.0.1/*');
    expect(matchPattern('wss://api.example.org/v1/ws')).toBe('https://api.example.org/*');
  });

  it('keeps a strict CSP and narrow content script matches', () => {
    expect(EXTENSION_CSP).toContain("script-src 'self'");
    expect(EXTENSION_CSP).not.toMatch(/unsafe-eval|unsafe-inline|wasm-unsafe-eval|https?:/);
    expect(CONTENT_MATCHES).not.toContain('<all_urls>');
    expect(CONTENT_MATCHES.some((m) => m.startsWith('http://*'))).toBe(false);
    expect(
      OPTIONAL_HOSTS.every(
        (h) => h.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)\//.test(h),
      ),
    ).toBe(true);
    expect(WALLET_NAME).toBe(`${BRAND.short} Wallet`);
  });
});

describe('isExtensionPage', () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop';
  const BASE = `chrome-extension://${ID}/`;
  it('accepts only this extension pages', () => {
    expect(isExtensionPage({ id: ID, url: `${BASE}popup.html` }, ID, BASE)).toBe(true);
    expect(isExtensionPage({ id: ID, url: `${BASE}approval.html?x=1` }, ID, BASE)).toBe(true);
    expect(isExtensionPage({ id: ID, url: 'https://evil.example/' }, ID, BASE)).toBe(false);
    expect(isExtensionPage({ id: 'other', url: `${BASE}popup.html` }, ID, BASE)).toBe(false);
    expect(
      isExtensionPage({ id: ID, url: `${BASE}popup.html`, tab: { id: 1 }, frameId: 0 }, ID, BASE),
    ).toBe(true);
    expect(isExtensionPage(undefined, ID, BASE)).toBe(false);
  });
});

describe('bundle check', () => {
  const phrase = 'staff enlist spread adult cluster across journey';
  it('flags eval calls, new Function, remote scripts and test mnemonic words', () => {
    const problems = findProblems(
      [
        { path: 'a.js', text: 'const x = eval(code);' },
        { path: 'b.js', text: 'const f = new Function("return 1")' },
        { path: 'c.html', text: '<script src="https://cdn.example/x.js"></script>' },
        { path: 'd.js', text: 'const m = "adult cluster across";' },
      ],
      [phrase],
    );
    expect(problems).toEqual([
      'a.js: eval call',
      'b.js: new Function',
      'c.html: remote script https://cdn.example/x.js',
      'd.js: contains words of a test mnemonic',
    ]);
  });

  it('allows methods named eval, local scripts and the BIP39 word list order', () => {
    const problems = findProblems(
      [
        { path: 'a.js', text: 'const p={eval(e,t,n=!1){return e}};p.eval(1,2);' },
        { path: 'b.html', text: '<script type="module" src="/chunks/popup.js"></script>' },
        { path: 'c.js', text: '"abandon ability able about above absent absorb"' },
      ],
      [phrase, 'abandon abandon abandon abandon about'],
    );
    expect(problems).toEqual([]);
  });

  it('checks the generated manifest', () => {
    const good = {
      permissions: ['storage', 'alarms'],
      host_permissions: hostPermissions(),
      content_security_policy: { extension_pages: EXTENSION_CSP },
      content_scripts: [{ all_frames: false, world: 'MAIN' }],
    };
    expect(checkManifest(good)).toEqual([]);
    expect(checkManifest({ ...good, permissions: ['storage', 'alarms', 'tabs'] })[0]).toMatch(
      /permissions/,
    );
    expect(
      checkManifest({ ...good, host_permissions: [...good.host_permissions, '<all_urls>'] }),
    ).toHaveLength(2);
    expect(
      checkManifest({
        ...good,
        content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval'" },
      }),
    ).toEqual(['manifest: CSP changed']);
    expect(checkManifest({ ...good, content_scripts: [{ all_frames: true }] })).toEqual([
      'manifest: content script in all frames',
    ]);
  });
});
