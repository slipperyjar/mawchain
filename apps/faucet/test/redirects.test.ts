// @vitest-environment node
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { netlifyRedirects, redirectsFile, serviceOrigin } from '../tools/redirects';

describe('serviceOrigin', () => {
  it('accepts a bare https origin', () => {
    expect(serviceOrigin('https://faucet-api.example.com')).toBe('https://faucet-api.example.com');
    expect(serviceOrigin(' https://faucet-api.example.com/ ')).toBe(
      'https://faucet-api.example.com',
    );
    expect(serviceOrigin('http://127.0.0.1:8090')).toBe('http://127.0.0.1:8090');
  });

  it('refuses anything that could proxy elsewhere', () => {
    expect(() => serviceOrigin('faucet-api.example.com')).toThrow(/not a URL/);
    expect(() => serviceOrigin('http://faucet-api.example.com')).toThrow(/https/);
    expect(() => serviceOrigin('https://faucet-api.example.com/api')).toThrow(/bare origin/);
    expect(() => serviceOrigin('https://u:p@faucet-api.example.com')).toThrow(/bare origin/);
    expect(() => serviceOrigin('https://faucet-api.example.com/?a=1')).toThrow(/bare origin/);
  });
});

describe('redirectsFile', () => {
  it('proxies /api first, then the SPA fallback', () => {
    const lines = redirectsFile('https://f.example').split('\n');
    expect(lines[1]).toBe('/api/*  https://f.example/api/:splat  200');
    expect(lines[2]).toBe('/*  /index.html  200');
  });
});

type Hook = (...args: unknown[]) => unknown;
function run(env: NodeJS.ProcessEnv) {
  const dir = mkdtempSync(join(tmpdir(), 'faucet-redirects-'));
  const plugin = netlifyRedirects(env) as unknown as Record<string, Hook>;
  const errors: string[] = [];
  const ctx = {
    error: (m: string) => {
      errors.push(m);
      throw new Error(m);
    },
  };
  (plugin['configResolved'] as Hook)({ root: dir, build: { outDir: 'dist' } });
  return {
    dir,
    errors,
    start: () => (plugin['buildStart'] as Hook).call(ctx),
    close: async () => {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(join(dir, 'dist'), { recursive: true });
      await (plugin['closeBundle'] as Hook).call(ctx);
    },
  };
}

describe('netlifyRedirects', () => {
  it('fails a Netlify build without the service URL', () => {
    const r = run({ NETLIFY: 'true' });
    expect(() => r.start()).toThrow(/FAUCET_SERVICE_URL is required/);
  });

  it('skips the file on CI and local builds without the variable', async () => {
    const r = run({});
    r.start();
    await r.close();
    expect(existsSync(join(r.dir, 'dist/_redirects'))).toBe(false);
  });

  it('writes the proxy rule when the variable is set', async () => {
    const r = run({ NETLIFY: 'true', FAUCET_SERVICE_URL: 'https://faucet-api.example.com' });
    r.start();
    await r.close();
    expect(readFileSync(join(r.dir, 'dist/_redirects'), 'utf8')).toContain(
      '/api/*  https://faucet-api.example.com/api/:splat  200',
    );
  });

  it('rejects a bad URL at build start', () => {
    const r = run({ FAUCET_SERVICE_URL: 'http://evil.example' });
    expect(() => r.start()).toThrow(/https/);
  });
});
