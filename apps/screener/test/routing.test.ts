import { describe, expect, it } from 'vitest';
import { router } from '../src/router';
import { embedRewrite } from '../vite.config';

describe('routing', () => {
  it('keeps shared filter links plain (numbers are not quoted)', () => {
    const s = router.options.stringifySearch?.({ minLiq: '100', sort: 'volume:desc', w: 'h6' });
    expect(s).toBe('?minLiq=100&sort=volume%3Adesc&w=h6');
    expect(router.options.parseSearch?.('?minLiq=100&w=h6')).toMatchObject({ w: 'h6' });
  });

  it('dev/preview servers rewrite /embed/:ta to the embed entry, keeping the query', () => {
    const plugin = embedRewrite();
    let handler: ((req: { url?: string }, res: unknown, next: () => void) => void) | null = null;
    const server = { middlewares: { use: (h: typeof handler) => (handler = h) } };
    (plugin.configureServer as (s: unknown) => void)(server);
    const run = (url: string) => {
      const req = { url };
      handler?.(req, null, () => undefined);
      return req.url;
    };
    expect(run('/embed/maw1abc?tf=1h')).toBe('/embed.html?tf=1h');
    expect(run('/embed/maw1abc')).toBe('/embed.html');
    expect(run('/t/maw1abc')).toBe('/t/maw1abc');
    expect(run('/embed/a/b')).toBe('/embed/a/b');
  });
});
