/**
 * The site's own waitlist client: same origin as the page (the Worker serves both), so the
 * session cookie is first-party. All requests go through @degen/sdk (no raw fetch, CONTRIBUTING.md).
 */
import { DegenWaitlist } from '@degen/sdk/waitlist';

let client: DegenWaitlist | null = null;

export function waitlistApi(): DegenWaitlist {
  client ??= new DegenWaitlist({ baseUrl: `${window.location.origin}/api` });
  return client;
}

/** Tests inject a client with a fake fetch. */
export function setWaitlistApi(c: DegenWaitlist | null): void {
  client = c;
}
