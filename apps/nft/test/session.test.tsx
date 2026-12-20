import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  address: 'maw1creator' as string | null,
  matches: false,
  signIn: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('@degen/react', () => ({
  useWallet: () => ({ address: state.address }),
  useSession: () => ({ matchesWallet: state.matches, signIn: state.signIn }),
  useDegen: () => ({ api: {} }),
}));

const { useEnsureSession } = await import('../src/hooks/useEnsureSession');

describe('session for a whole deploy', () => {
  beforeEach(() => {
    state.address = 'maw1creator';
    state.matches = false;
    state.signIn.mockReset();
    state.signIn.mockImplementation(() => new Promise((r) => setTimeout(r, 10)));
  });

  it('signs in once for many uploads started from one click', async () => {
    const { result } = renderHook(() => useEnsureSession());
    const ensure = result.current.ensure; // the closure a deploy keeps
    await act(async () => {
      await Promise.all([ensure(), ensure(), ensure(), ensure()]);
      await ensure();
      await ensure();
    });
    expect(state.signIn).toHaveBeenCalledTimes(1);
  });

  it('skips the sign-in when the session already matches, and asks again after a sign-out', async () => {
    state.matches = true;
    const { result, rerender } = renderHook(() => useEnsureSession());
    await act(() => result.current.ensure());
    expect(state.signIn).not.toHaveBeenCalled();
    state.matches = false;
    rerender();
    await act(() => result.current.ensure());
    expect(state.signIn).toHaveBeenCalledTimes(1);
  });

  it('refuses without a wallet', async () => {
    state.address = null;
    const { result } = renderHook(() => useEnsureSession());
    await expect(result.current.ensure()).rejects.toThrow(/Connect a wallet/);
    expect(state.signIn).not.toHaveBeenCalled();
  });
});
