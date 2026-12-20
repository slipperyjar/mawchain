// Verbatim copy of the TS block of docs/knowledge/02-interfaces.md §3.1 (Faucet API, P09). Do not edit
// here: change 02 first, add a §13 changelog entry, bump the minor version of @degen/types and list the
// affected blocks. test/verbatim.test.ts fails if this file and 02 drift apart.

import type { Address, Amount, UnixMs } from './api';

export type FaucetClaimStatus = 'queued' | 'sent' | 'confirmed' | 'failed';

/** Why a claim is refused: `reason` of an error body, also listed by `GET /me`. */
export type FaucetDenyReason =
  | 'NO_SESSION' | 'SESSION_MISMATCH' | 'X_NOT_LINKED' | 'X_TOO_NEW'
  | 'COOLDOWN' | 'IP_LIMIT' | 'GLOBAL_LIMIT' | 'CAPTCHA_FAILED' | 'BAD_ADDRESS'
  | 'DRY' | 'PAUSED' | 'NOT_CONFIGURED';

export interface FaucetClaim {
  id: string;                          // opaque
  address: Address;
  amount: Amount;                      // udegen, decided by the server (bonus included)
  bonus: boolean;
  status: FaucetClaimStatus;
  txHash: string | null;               // set from `sent`
  height: number | null;               // set on `confirmed`
  error: string | null;                // set on `failed`: human-readable English
  createdAt: UnixMs; updatedAt: UnixMs;
}

export interface FaucetStatus {
  enabled: boolean;                    // false when paused, dry or not configured
  paused: boolean; dry: boolean;
  faucetAddress: Address | null;
  balance: Amount;                     // rounded down to whole DEGEN, in base units
  amount: Amount;                      // base payout, udegen
  bonusMultiplier: number;
  queue: number;                       // claims waiting for the next batch
  cooldownHours: number; minXAgeDays: number; requireX: boolean;
  ipPerDay: number; globalPerHour: number; globalRemaining: number;
  turnstileSiteKey: string | null;     // null: no captcha (localnet only)
  mockX: boolean;                      // localnet test flag: X linking is simulated
}

export interface FaucetEligibility {
  address: Address | null;             // session address; null when signed out
  x: { handle: string; createdAt: UnixMs | null; ageOk: boolean } | null;
  amount: Amount;                      // what a claim would pay now
  bonus: boolean;
  nextClaimAt: UnixMs | null;          // end of the cooldown of this address or X account
  reasons: FaucetDenyReason[];         // empty: a claim would pass (captcha aside)
  lastClaim: FaucetClaim | null;
}

export interface FaucetErrorBody {
  error: { code: string; reason: FaucetDenyReason | null; message: string; retryAt: UnixMs | null };
}
