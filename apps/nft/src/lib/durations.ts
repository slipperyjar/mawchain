/** Listing and offer durations (01 §11: expiry after the block time, at most 365 days ahead). */
export const DURATIONS = [
  { value: '1d', label: '1 day', ms: 86_400_000 },
  { value: '7d', label: '7 days', ms: 7 * 86_400_000 },
  { value: '30d', label: '30 days', ms: 30 * 86_400_000 },
  { value: 'none', label: 'No expiry', ms: null },
] as const;

export type DurationValue = (typeof DURATIONS)[number]['value'];

/** Expiry in epoch ms from the chain clock, or undefined for "no expiry". */
export function expiryFrom(d: DurationValue, chainNow: number): number | undefined {
  const ms = DURATIONS.find((x) => x.value === d)?.ms ?? null;
  return ms === null ? undefined : chainNow + ms;
}
