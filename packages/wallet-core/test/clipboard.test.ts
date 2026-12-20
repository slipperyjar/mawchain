import { afterEach, describe, expect, it, vi } from 'vitest';
import { copySecret } from '../src/clipboard.ts';
import { CLIPBOARD_CLEAR_MS } from '../src/constants.ts';

function fakeClipboard(opts: { canRead: boolean }) {
  const state = { text: '' };
  const clipboard = {
    writeText: vi.fn(async (t: string) => {
      state.text = t;
    }),
    readText: opts.canRead ? vi.fn(async () => state.text) : undefined,
  };
  vi.stubGlobal('navigator', { clipboard });
  return { state, clipboard };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('copySecret', () => {
  it('wipes the clipboard 60 s after copying a secret', async () => {
    vi.useFakeTimers();
    const { state } = fakeClipboard({ canRead: true });
    expect(CLIPBOARD_CLEAR_MS).toBe(60_000);
    expect(await copySecret('word '.repeat(12).trim())).toBe(true);
    expect(state.text).toContain('word');
    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS - 1);
    expect(state.text).toContain('word');
    await vi.advanceTimersByTimeAsync(1);
    expect(state.text).toBe('');
  });

  it('leaves something the user copied later alone', async () => {
    vi.useFakeTimers();
    const { state } = fakeClipboard({ canRead: true });
    await copySecret('secret phrase here');
    state.text = 'maw1someaddress';
    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
    expect(state.text).toBe('maw1someaddress');
  });

  it('clears unconditionally when the clipboard cannot be read back', async () => {
    vi.useFakeTimers();
    const { state } = fakeClipboard({ canRead: false });
    await copySecret('secret phrase here');
    state.text = 'something else';
    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_MS);
    expect(state.text).toBe('');
  });

  it('reports false without a clipboard API', async () => {
    vi.stubGlobal('navigator', {});
    expect(await copySecret('x')).toBe(false);
  });
});
