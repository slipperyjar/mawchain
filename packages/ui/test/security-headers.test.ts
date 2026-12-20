// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { headersFor } from '../src/vite/security-headers';

describe('securityHeaders() _headers output (P19 finding 001)', () => {
  it('targets the network of the build mode', () => {
    expect(headersFor('swap', 'production', [])).toContain('upgrade-insecure-requests');
    expect(headersFor('swap', 'development', [])).toContain('http://127.0.0.1:26657');
    expect(headersFor('swap', 'devnet', [])).toContain('https://rpc.devnet.');
  });

  it('allows inline scripts of the built HTML by hash', () => {
    const out = headersFor('pump', 'production', [
      { file: 'index.html', source: '<script>window.x=1</script><script src="/a.js"></script>' },
    ]);
    expect(out).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/]+=*';/);
    const scripts = /script-src ([^;]*);/.exec(out)?.[1] ?? '';
    expect(scripts).not.toContain('unsafe');
  });

  it('fails the build on inline handlers the policy would block', () => {
    expect(() =>
      headersFor('trade', 'production', [
        { file: 'index.html', source: '<button onclick="buy()">Buy</button>' },
      ]),
    ).toThrow(/index\.html: onclick/);
  });
});
