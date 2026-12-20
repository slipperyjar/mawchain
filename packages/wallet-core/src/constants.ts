/**
 * Wallet-wide constants (P08). Network parameters never live here: they come from `@degen/config`.
 */
import { BRAND, CHAIN } from '@degen/config';

/** Default auto-lock delay (P08 §1). */
export const AUTO_LOCK_DEFAULT_MINUTES = 15;
export const AUTO_LOCK_MIN_MINUTES = 1;
export const AUTO_LOCK_MAX_MINUTES = 60;

/** Minimum vault password length (P08 §1). */
export const MIN_PASSWORD_LENGTH = 8;

/** Every dApp request (connect, sign) expires after this long (P08 §3). */
export const REQUEST_TIMEOUT_MS = 5 * 60_000;

/** A copied seed phrase is wiped from the clipboard after this long (P08 §6). */
export const CLIPBOARD_CLEAR_MS = 60_000;

/** Seed words the user re-types during onboarding (P08 §2). */
export const VERIFY_WORD_COUNT = 3;

/** Levenshtein distance at or below which a host counts as a look-alike of an official one. */
export const LOOKALIKE_MAX_DISTANCE = 2;

/** Discovery info of the provider (02 §5). `rdns` is fixed by the contract. */
export const PROVIDER_RDNS = 'xyz.degen.wallet';
export const PROVIDER_NAME = `${BRAND.short} Wallet`;

/** Blocklist published next to the hub (P08 §1): `https://{DOMAIN}/wallet-blocklist.json`. */
export const BLOCKLIST_PATH = '/wallet-blocklist.json';
/** Refresh the remote blocklist at most this often. */
export const BLOCKLIST_REFRESH_MS = 6 * 60 * 60_000;

/** App tag of the wallet's own transactions (02 §1.6). */
export const WALLET_APP_ID = 'wallet' as const;

/** Storage keys (extension `chrome.storage.local`, web IndexedDB). Prefixed with the code name. */
export const STORAGE_KEYS = {
  vault: `${CHAIN.codename}:wallet:vault`,
  settings: `${CHAIN.codename}:wallet:settings`,
  sites: `${CHAIN.codename}:wallet:sites`,
  blocklist: `${CHAIN.codename}:wallet:blocklist`,
} as const;
