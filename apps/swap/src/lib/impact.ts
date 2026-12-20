/**
 * Price impact levels of the swap preview (P10 §3): above 3 % the value turns `--wait`, above
 * 10 % it turns `--down` and the trade needs an explicit checkbox confirmation.
 */
export const IMPACT_WARN_BPS = 300;
export const IMPACT_CONFIRM_BPS = 1000;

export type ImpactLevel = 'ok' | 'warn' | 'high';

export function impactLevel(bps: number): ImpactLevel {
  if (bps > IMPACT_CONFIRM_BPS) return 'high';
  if (bps > IMPACT_WARN_BPS) return 'warn';
  return 'ok';
}

/** MonoValue tone for an impact value. */
export function impactTone(bps: number): 'bone' | 'wait' | 'down' {
  const l = impactLevel(bps);
  return l === 'high' ? 'down' : l === 'warn' ? 'wait' : 'bone';
}
