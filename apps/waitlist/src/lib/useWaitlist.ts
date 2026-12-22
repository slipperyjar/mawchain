/**
 * Waitlist state for the Enlist panel: loads `GET /state` and runs every action through the SDK
 * client. The server decides who is in line and at which spot; the page only redraws from what
 * comes back.
 */
import type { WaitlistState } from '@degen/types';
import { toast } from '@degen/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { waitlistApi } from './api.ts';
import { errorText, reasonOf } from './errors.ts';
import { takeLandingParams, X_RESULT_TEXT } from './landing.ts';

export type Busy = 'signin' | 'email' | 'logout' | 'delete';

export interface WaitlistModel {
  state: WaitlistState | null;
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  busy: Busy | null;
  reload: () => Promise<void>;
  signIn: (turnstileToken: string | null) => Promise<boolean>;
  setEmail: (email: string | null) => Promise<boolean>;
  logout: () => Promise<void>;
  deleteMe: () => Promise<boolean>;
}

export function useWaitlist(): WaitlistModel {
  const [state, setState] = useState<WaitlistState | null>(null);
  const [status, setStatus] = useState<WaitlistModel['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const live = useRef(true);

  const reload = useCallback(async () => {
    try {
      const s = await waitlistApi().state();
      if (!live.current) return;
      setState(s);
      setStatus('ready');
      setError(null);
    } catch (e) {
      if (!live.current) return;
      setError(errorText(e));
      setStatus((st) => (st === 'ready' ? st : 'error'));
    }
  }, []);

  // first load: the X sign-in result, then state
  useEffect(() => {
    live.current = true;
    const { x } = takeLandingParams();
    if (x) {
      const t = X_RESULT_TEXT[x];
      if (t.ok) toast.success(t.title, { description: t.text });
      else toast.error(t.title, { description: t.text });
    }
    void reload();
    return () => {
      live.current = false;
    };
  }, [reload]);

  // refresh when the visitor comes back to the tab (the line may have moved)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  const fail = useCallback(
    (e: unknown, title: string) => {
      const reason = reasonOf(e);
      toast.error(title, { description: errorText(e) });
      if (reason === 'NO_SESSION' || reason === 'REVIEW') void reload();
    },
    [reload],
  );

  // Back from X with the back button: the page comes out of the back-forward cache as it was left,
  // spinner included.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      void reload();
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, [reload]);

  /**
   * Without Turnstile the top window goes straight to `GET /auth/x/start`, which answers with X's
   * consent screen. With Turnstile the token goes to `POST /auth/x/start` first.
   */
  const signIn = useCallback(
    async (turnstileToken: string | null) => {
      setBusy('signin');
      try {
        if (turnstileToken === null) {
          window.location.assign(waitlistApi().xSignInUrl());
          return true;
        }
        const { url } = await waitlistApi().startXSignIn({ turnstileToken });
        const target = new URL(url);
        if (target.protocol !== 'https:') throw new Error('bad authorize URL');
        window.location.assign(target.href);
        return true;
      } catch (e) {
        fail(e, 'Could not start X sign-in');
        setBusy(null);
        return false;
      }
    },
    [fail],
  );

  const setEmail = useCallback(
    async (email: string | null) => {
      setBusy('email');
      try {
        const me = await waitlistApi().setEmail(email);
        setState((s) => (s ? { ...s, me } : s));
        toast.success(email ? 'Email saved' : 'Email removed');
        return true;
      } catch (e) {
        fail(e, 'Email not saved');
        return false;
      } finally {
        setBusy(null);
      }
    },
    [fail],
  );

  const logout = useCallback(async () => {
    setBusy('logout');
    try {
      await waitlistApi().logout();
    } catch (e) {
      fail(e, 'Sign-out failed');
    } finally {
      setBusy(null);
      await reload();
    }
  }, [fail, reload]);

  const deleteMe = useCallback(async () => {
    setBusy('delete');
    try {
      await waitlistApi().deleteMe();
      toast.success('Entry deleted', { description: 'Your spot and email are gone.' });
      await reload();
      return true;
    } catch (e) {
      fail(e, 'Delete failed');
      return false;
    } finally {
      setBusy(null);
    }
  }, [fail, reload]);

  return { state, status, error, busy, reload, signIn, setEmail, logout, deleteMe };
}
