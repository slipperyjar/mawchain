import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BASE_HEADERS,
  SCREENER_APP_PATHS,
  SCREENER_EMBED_PATHS,
  TURNSTILE_ORIGIN,
  blockedInlineCode,
  bridgeOrigins,
  contentSecurityPolicy,
  cspDirectives,
  inlineScriptHashes,
  networkOrigins,
  renderNetlifyHeaders,
  securityHeaderRules,
} from '../src/headers.ts';
import { APP_PORTS, ENDPOINTS, ENVS } from '../src/generated.ts';
import type { AppName } from '../src/generated.ts';
import { BRIDGE } from '../src/bridge.ts';
import { envForMode } from '../src/env.ts';

const APPS = Object.keys(APP_PORTS) as AppName[];

function directive(csp: string, name: string): string[] {
  const part = csp.split('; ').find((p) => p === name || p.startsWith(`${name} `));
  if (part === undefined) throw new Error(`${name} missing in ${csp}`);
  return part.split(' ').slice(1);
}

function header(rule: { headers: Array<[string, string]> }, name: string): string | undefined {
  return rule.headers.find(([k]) => k === name)?.[1];
}

describe('content security policy (P19 finding 001)', () => {
  it.each(ENVS)('every app on %s: no framing, no plugins, no inline or eval scripts', (env) => {
    for (const app of APPS) {
      const csp = contentSecurityPolicy({ app, env });
      expect(directive(csp, 'default-src')).toEqual(["'self'"]);
      expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
      expect(directive(csp, 'object-src')).toEqual(["'none'"]);
      expect(directive(csp, 'base-uri')).toEqual(["'self'"]);
      const scripts = directive(csp, 'script-src');
      expect(scripts).toContain("'self'");
      expect(scripts).not.toContain("'unsafe-inline'");
      expect(scripts).not.toContain("'unsafe-eval'");
      expect(scripts.filter((s) => s.startsWith('http'))).toEqual(
        app === 'faucet' ? [TURNSTILE_ORIGIN] : [],
      );
    }
  });

  it.each(ENVS)('connect-src reaches every endpoint of %s and nothing else', (env) => {
    const connect = directive(contentSecurityPolicy({ app: 'swap', env }), 'connect-src');
    const e = ENDPOINTS[env];
    for (const url of [e.rpc, e.rpcWs, e.rest, e.api, e.apiWs]) {
      expect(connect).toContain(new URL(url).origin);
    }
    expect(connect).toEqual(["'self'", ...networkOrigins(env)]);
    expect(connect.some((s) => s === 'https:' || s === 'wss:' || s === '*')).toBe(false);
  });

  it.each(ENVS)('the bridge app also reaches the external networks of %s', (env) => {
    const connect = directive(contentSecurityPolicy({ app: 'bridge', env }), 'connect-src');
    for (const c of BRIDGE.networks[env].chains) {
      expect(connect).toContain(new URL(c.rpc).origin);
      if (c.ws) expect(connect).toContain(new URL(c.ws).origin);
    }
    expect(bridgeOrigins(env).length).toBeGreaterThan(0);
    const swap = directive(contentSecurityPolicy({ app: 'swap', env }), 'connect-src');
    for (const o of bridgeOrigins(env)) {
      if (!networkOrigins(env).includes(o)) expect(swap).not.toContain(o);
    }
  });

  it('faucet frames only Turnstile; other apps frame only themselves', () => {
    expect(
      directive(contentSecurityPolicy({ app: 'faucet', env: 'testnet' }), 'frame-src'),
    ).toEqual(["'self'", TURNSTILE_ORIGIN]);
    expect(directive(contentSecurityPolicy({ app: 'trade', env: 'testnet' }), 'frame-src')).toEqual(
      ["'self'"],
    );
  });

  it('adds inline script hashes and wasm only when asked', () => {
    const csp = contentSecurityPolicy({
      app: 'docs',
      env: 'testnet',
      scriptHashes: ['sha256-AAA=', 'sha256-AAA='],
      wasm: true,
    });
    expect(directive(csp, 'script-src')).toEqual(["'self'", "'sha256-AAA='", "'wasm-unsafe-eval'"]);
    expect(directive(contentSecurityPolicy({ app: 'swap', env: 'testnet' }), 'script-src')).toEqual(
      ["'self'"],
    );
  });

  it('upgrades insecure requests outside the localnet only', () => {
    expect(contentSecurityPolicy({ app: 'swap', env: 'testnet' })).toContain(
      'upgrade-insecure-requests',
    );
    expect(contentSecurityPolicy({ app: 'swap', env: 'local' })).not.toContain(
      'upgrade-insecure-requests',
    );
  });

  it('is deterministic and ordered', () => {
    const a = cspDirectives({ app: 'scan', env: 'devnet' });
    const b = cspDirectives({ app: 'scan', env: 'devnet' });
    expect(a).toEqual(b);
    expect(a[0]?.[0]).toBe('default-src');
  });
});

describe('header rules', () => {
  it('every app except the screener: one /* rule with CSP, XFO DENY and the base headers', () => {
    for (const app of APPS.filter((a) => a !== 'screener')) {
      const rules = securityHeaderRules(app, 'testnet');
      expect(rules.map((r) => r.path)).toEqual(['/*']);
      const r = rules[0]!;
      expect(header(r, 'X-Frame-Options')).toBe('DENY');
      expect(header(r, 'Content-Security-Policy')).toContain("frame-ancestors 'none'");
      for (const [k, v] of BASE_HEADERS) expect(header(r, k)).toBe(v);
    }
  });

  it('screener: app routes refuse framing, the embed is frameable, the rules never overlap', () => {
    const rules = securityHeaderRules('screener', 'testnet');
    expect(rules.map((r) => r.path)).toEqual([...SCREENER_APP_PATHS, ...SCREENER_EMBED_PATHS]);
    expect(rules.some((r) => r.path === '/*')).toBe(false);
    for (const r of rules) {
      const csp = header(r, 'Content-Security-Policy')!;
      expect(directive(csp, 'default-src')).toEqual(["'self'"]);
      if ((SCREENER_EMBED_PATHS as readonly string[]).includes(r.path)) {
        expect(directive(csp, 'frame-ancestors')).toEqual(['*']);
        expect(header(r, 'X-Frame-Options')).toBeUndefined();
      } else {
        expect(r.path.startsWith('/embed')).toBe(false);
        expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
        expect(header(r, 'X-Frame-Options')).toBe('DENY');
      }
    }
  });

  it('renders Netlify _headers and refuses header injection', () => {
    const text = renderNetlifyHeaders(securityHeaderRules('swap', 'testnet'), 'test');
    expect(
      text.startsWith('# generated by test - do not edit\n/*\n  Content-Security-Policy: '),
    ).toBe(true);
    expect(text.endsWith('\n')).toBe(true);
    expect(() => renderNetlifyHeaders([{ path: '/*', headers: [['X', 'a\nb']] }], 't')).toThrow();
  });
});

describe('inline code in built HTML', () => {
  const sha = (s: string) => `sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}`;

  it('hashes inline scripts exactly as written and skips external scripts and JSON', () => {
    const body = "document.documentElement.dataset.theme = 'dark';";
    const html = `<html><head>
      <script type="module" src="/assets/index.js"></script>
      <script>${body}</script>
      <script type="application/ld+json">{"@context":"https://schema.org"}</script>
      <script type="importmap">{"imports":{}}</script>
      <script>  </script>
      <script>${body}</script>
    </head></html>`;
    expect(inlineScriptHashes(html)).toEqual([sha(body), sha('{"imports":{}}')]);
  });

  it('known vector: sha256 of alert(1)', () => {
    // Cross-checked with `printf 'alert(1)' | openssl dgst -sha256 -binary | base64`.
    expect(inlineScriptHashes('<script>alert(1)</script>')).toEqual([
      'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI=',
    ]);
  });

  it('finds inline handlers and javascript: URLs but not text inside scripts', () => {
    expect(blockedInlineCode('<button onclick="go()">x</button>')).toEqual(['onclick']);
    expect(blockedInlineCode('<a href="javascript:void(0)">x</a>')).toEqual(['javascript:']);
    expect(blockedInlineCode('<img src=x onerror=alert(1)>')).toEqual(['onerror']);
    expect(blockedInlineCode('<script>el.onclick = () => 1; "<a onclick=1>"</script>')).toEqual([]);
    expect(blockedInlineCode('<p>Use onclick= handlers sparingly</p>')).toEqual([]);
    expect(blockedInlineCode('<div data-online="1" aria-label="x"></div>')).toEqual([]);
  });
});

describe('envForMode', () => {
  it('maps Vite modes the same way as getEnv', () => {
    expect(envForMode('production')).toBe('testnet');
    expect(envForMode('devnet')).toBe('devnet');
    expect(envForMode('testnet')).toBe('testnet');
    expect(envForMode('development')).toBe('local');
    expect(envForMode('local')).toBe('local');
  });
});
