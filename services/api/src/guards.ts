/** Request guards: session, moderator, common param parsing. */
import type { FastifyRequest } from 'fastify';
import { addressKind } from '@degen/sdk/address';
import { z } from 'zod';
import type { Deps } from './context.ts';
import { badRequest, forbidden, notConfigured, unauthorized } from './errors.ts';
import {
  SESSION_COOKIE,
  isRevoked,
  readCookie,
  verifySession,
  type SessionClaims,
} from './session.ts';

const cache = new WeakMap<FastifyRequest, Promise<(SessionClaims & { sig: string }) | null>>();

/** Session of the request, or null (no cookie, bad signature, expired, revoked, no secret). */
export function getSession(
  d: Deps,
  req: FastifyRequest,
): Promise<(SessionClaims & { sig: string }) | null> {
  let p = cache.get(req);
  if (!p) {
    p = (async () => {
      const secret = d.env.sessionSecret;
      const raw = readCookie(req.headers.cookie, SESSION_COOKIE);
      if (!secret || !raw) return null;
      const s = verifySession(raw, secret);
      if (!s || (await isRevoked(d.redis, s.sig))) return null;
      return s;
    })();
    cache.set(req, p);
  }
  return p;
}

export async function requireSession(
  d: Deps,
  req: FastifyRequest,
): Promise<SessionClaims & { sig: string }> {
  if (!d.env.sessionSecret) throw notConfigured('Sign-in', ['SESSION_SECRET']);
  const s = await getSession(d, req);
  if (!s) throw unauthorized();
  (req as FastifyRequest & { authed?: boolean }).authed = true;
  return s;
}

export async function requireModerator(
  d: Deps,
  req: FastifyRequest,
): Promise<SessionClaims & { sig: string }> {
  const s = await requireSession(d, req);
  if (!d.env.moderators.includes(s.addr)) throw forbidden('moderators only');
  return s;
}

export const isModerator = async (d: Deps, req: FastifyRequest): Promise<boolean> => {
  const s = await getSession(d, req);
  return !!s && d.env.moderators.includes(s.addr);
};

// ------------------------------------------------------------------ zod params

export const zAccount = z
  .string()
  .refine((s) => addressKind(s) === 'account', 'must be a wallet address (maw1…)');
export const zTa = z.string().refine((s) => addressKind(s) === 'ta', 'must be a token address');
export const zCollection = z
  .string()
  .refine((s) => addressKind(s) === 'ta', 'must be a collection address');
export const zLimit = (def: number, max: number) =>
  z.coerce.number().int().min(1).max(max).default(def);
export const zCursor = z.string().max(512).optional();
export const zFlag = z.enum(['0', '1']).optional();

export function assertAccount(s: string): string {
  if (addressKind(s) !== 'account') throw badRequest('address must be a wallet address (maw1…)');
  return s;
}
