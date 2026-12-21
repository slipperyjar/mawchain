/** A fake waitlist API behind the real SDK client: records calls, answers from a mutable state. */
import { DegenWaitlist } from '@degen/sdk/waitlist';
import type { WaitlistMe, WaitlistState } from '@degen/types';
import { setWaitlistApi } from '../../src/lib/api.ts';

export const NOW = 1_800_000_000_000;

export function me(p: Partial<WaitlistMe> = {}): WaitlistMe {
  return {
    xHandle: 'trench_rat',
    xName: 'Trench Rat',
    avatar: false,
    email: null,
    spot: 3,
    status: 'ok',
    joinedAt: NOW - 1000,
    ...p,
  };
}

export function state(p: Partial<WaitlistState> = {}): WaitlistState {
  return {
    open: true,
    total: 42,
    xHandle: 'trenchtest',
    turnstileSiteKey: null,
    me: null,
    now: Date.now(),
    ...p,
  };
}

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** A JSON answer, a raw Response (e.g. an image), or undefined for the default. */
export type Handler = (c: Call) => { status?: number; body: unknown } | Response | undefined;

export function installFakeApi(initial: WaitlistState, handler: Handler = () => undefined) {
  let current = initial;
  const calls: Call[] = [];
  const fetchFn = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, '') + url.search,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const custom = handler(call);
    if (custom instanceof Response) return custom;
    if (custom) return Response.json(custom.body, { status: custom.status ?? 200 });
    if (call.path === '/state') return Response.json({ ...current, now: Date.now() });
    return Response.json(
      { error: { code: 'NOT_FOUND', reason: null, message: 'no route', retryAt: null } },
      { status: 404 },
    );
  };
  setWaitlistApi(
    new DegenWaitlist({ baseUrl: 'https://waitlist.test/api', fetch: fetchFn, retries: 0 }),
  );
  return {
    calls,
    set(s: WaitlistState) {
      current = s;
    },
  };
}
