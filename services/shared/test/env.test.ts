import { describe, expect, it } from 'vitest';
import { BRAND } from '@degen/config';
import { loadApiEnv, loadIndexerEnv } from '../src/env.ts';

const base = { DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x' };

describe('server env', () => {
  it('requires the database and redis', () => {
    expect(() => loadApiEnv({ REDIS_URL: 'redis://x' })).toThrow(/DATABASE_URL/);
    expect(() => loadIndexerEnv({ DATABASE_URL: 'postgres://x' })).toThrow(/REDIS_URL/);
  });

  it('reports disabled feature groups by name only', () => {
    const env = loadApiEnv({ ...base });
    expect(env.missing).toEqual(
      expect.arrayContaining(['SESSION_SECRET', 'INTERNAL_TOKEN', 'X_CLIENT_ID', 'MODERATORS']),
    );
    expect(env.missing).not.toContain('SITE_URL');
    expect(env.missing).not.toContain('X_CLIENT_SECRET');
    const full = loadApiEnv({
      ...base,
      SESSION_SECRET: 's'.repeat(32),
      INTERNAL_TOKEN: 't'.repeat(24),
      X_CLIENT_ID: 'id',
      MODERATORS: 'maw1abc',
      S3_ENDPOINT: 'https://s3',
      S3_BUCKET: 'b',
      S3_ACCESS_KEY: 'a',
      S3_SECRET_KEY: 'k',
    });
    expect(full.missing).toEqual([]);
    expect(full.s3?.region).toBe('auto');
  });

  it('validates secrets and numbers', () => {
    expect(() => loadApiEnv({ ...base, SESSION_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => loadApiEnv({ ...base, INTERNAL_TOKEN: 'short' })).toThrow(/at least 24/);
    expect(() => loadApiEnv({ ...base, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadApiEnv({ ...base, TRUST_PROXY: 'maybe' })).toThrow(/TRUST_PROXY/);
    expect(loadApiEnv({ ...base, MODERATORS: 'a, b  c' }).moderators).toEqual(['a', 'b', 'c']);
  });

  it('reads TRUST_PROXY as a hop count', () => {
    expect(loadApiEnv(base).proxyHops).toBe(0); // local default: socket address
    expect(loadApiEnv({ ...base, TRUST_PROXY: 'true' }).proxyHops).toBe(1);
    expect(loadApiEnv({ ...base, TRUST_PROXY: '2' }).proxyHops).toBe(2);
    expect(loadApiEnv({ ...base, TRUST_PROXY: 'off' }).proxyHops).toBe(0);
    expect(() => loadApiEnv({ ...base, TRUST_PROXY: '9' })).toThrow(/TRUST_PROXY/);
  });

  it('reads the NFT URI base from NFT_URI_READ_URL on localnet (P15)', () => {
    expect(loadIndexerEnv({ ...base }).metadataUrlAliases).toEqual([]);
    expect(
      loadIndexerEnv({ ...base, NFT_URI_READ_URL: 'http://api:8080/media/' }).metadataUrlAliases,
    ).toEqual([{ from: `https://media.${BRAND.domain}`, to: 'http://api:8080/media' }]);
    expect(
      loadIndexerEnv({
        ...base,
        NFT_URI_BASE_URL: 'https://cdn.example/nft',
        NFT_URI_READ_URL: 'http://127.0.0.1:8080/media',
        METADATA_URL_ALIAS: 'https://a.example=http://b.example',
      }).metadataUrlAliases,
    ).toEqual([
      { from: 'https://a.example', to: 'http://b.example' },
      { from: 'https://cdn.example/nft', to: 'http://127.0.0.1:8080/media' },
    ]);
  });
});
