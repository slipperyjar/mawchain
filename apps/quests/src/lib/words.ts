/** Plain-word texts of refusals and timers (03 §9: short, imperative). */
import type { QuestDenyReason } from '@degen/types';
import { QuestsError } from '@degen/sdk';

const REASONS: Record<QuestDenyReason, string> = {
  NO_SESSION: 'Sign in first.',
  NO_PROFILE: 'Link X and join the campaign first.',
  X_NOT_LINKED: 'Link your X account first.',
  X_TAKEN: 'This X account already joined with another address.',
  NO_SEASON: 'No season is running right now.',
  INACTIVE: 'This quest is not running.',
  NOT_OPENED: 'Press GO first.',
  WAIT: 'Not yet. Finish it on X, then claim.',
  COOLDOWN: 'Done for now. Come back later.',
  BAD_LINK: 'Paste the link to your post on X.',
  HANDLE_MISMATCH: 'The post must come from your linked X account.',
  LINK_USED: 'That post was already used.',
  REVIEW: 'Held for a manual review. On-chain quests count once it is cleared.',
  NOT_ELIGIBLE: 'Not earned yet.',
  RATE_LIMITED: 'Too many requests. Wait a moment.',
  NOT_CONFIGURED: 'This part is not switched on yet.',
};

export function errorText(e: unknown): string {
  if (e instanceof QuestsError) {
    if (e.reason === 'HANDLE_MISMATCH' || e.reason === 'NOT_CONFIGURED') return e.message;
    if (e.reason) return REASONS[e.reason];
    if (e.status >= 500) return 'The server had a problem. Try again in a minute.';
    return e.message;
  }
  if (e instanceof Error && /fetch|network/i.test(e.message))
    return 'No connection to the server. Check your network.';
  if (e instanceof Error && e.message) return e.message.slice(0, 200);
  return 'Something went wrong.';
}

export const retryAtOf = (e: unknown): number | null =>
  e instanceof QuestsError ? e.retryAt : null;

/** `2d 04:05:06`, `04:05`, `0:09`. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}`;
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${m}:${pad(sec)}`;
}

/** The result of the API's X linking redirect (02 §6). */
export function xResultText(result: string, reason: string | null): { ok: boolean; text: string } {
  if (result === 'linked') return { ok: true, text: 'X linked.' };
  const why: Record<string, string> = {
    state: 'The link expired. Try again.',
    denied: 'X access was denied.',
    signin: 'Sign in again, then link X.',
    taken: 'This X account is linked to another address.',
    failed: 'X did not answer. Try again.',
    not_configured: 'X linking is not switched on for this network.',
  };
  return { ok: false, text: why[reason ?? ''] ?? 'X linking failed. Try again.' };
}
