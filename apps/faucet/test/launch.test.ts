import { describe, expect, it } from 'vitest';
import { toBech32 } from '@degen/sdk';
import { readLaunchParams, returnUrl, xStartUrl } from '../src/lib/launch';

const ADDR = toBech32(new Uint8Array(20).fill(1));

describe('readLaunchParams', () => {
  it('takes a valid ?address= and ignores anything else', () => {
    expect(readLaunchParams(`?address=${ADDR.toUpperCase()}`).address).toBe(ADDR);
    expect(readLaunchParams('?address=maw1nope').address).toBeNull();
    expect(readLaunchParams(`?address=${toBech32(new Uint8Array(32).fill(1))}`).address).toBeNull();
    expect(readLaunchParams('').address).toBeNull();
  });

  it('reads the X result', () => {
    expect(readLaunchParams('?x=linked').x).toEqual({ result: 'linked', reason: null });
    expect(readLaunchParams('?x=error&reason=taken').x).toEqual({
      result: 'error',
      reason: 'taken',
    });
    expect(readLaunchParams('?x=' + 'a'.repeat(100)).x?.result).toHaveLength(32);
  });
});

describe('X flow URLs', () => {
  it('comes back to the page without the old result', () => {
    expect(returnUrl(`https://faucet.example/?address=${ADDR}&x=error&reason=denied#top`)).toBe(
      `https://faucet.example/?address=${ADDR}`,
    );
  });

  it('builds the start URL with the return address', () => {
    const url = new URL(
      xStartUrl('https://api.example/v1/auth/x/start', 'https://faucet.example/'),
    );
    expect(url.origin + url.pathname).toBe('https://api.example/v1/auth/x/start');
    expect(url.searchParams.get('return')).toBe('https://faucet.example/');
    const local = new URL(xStartUrl('/v1/auth/x/start', 'http://localhost:3009/'));
    expect(local.href).toBe(
      'http://localhost:3009/v1/auth/x/start?return=http%3A%2F%2Flocalhost%3A3009%2F',
    );
  });
});
