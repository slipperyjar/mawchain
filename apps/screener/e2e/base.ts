import { APP_PORTS } from '@degen/config';

/**
 * The app on 127.0.0.1, not localhost: the local API is `http://127.0.0.1:8080` (chain.json), and
 * its `SameSite=Lax` session cookie only rides along on same-site requests. From a page on
 * localhost the cookie is never sent, so a sign-in would not stick.
 */
export const BASE = `http://127.0.0.1:${APP_PORTS.screener}`;
