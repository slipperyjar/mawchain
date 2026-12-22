import type { ReactNode } from 'react';

/**
 * Drops the old stencil brackets from a label: `[ LIVE ]` → `LIVE`. Labels written for the earlier
 * look still read right in MAW (03 §3); anything that is not a plain string passes through.
 */
export function unbracket<T extends ReactNode>(label: T): T | string {
  if (typeof label !== 'string') return label;
  const m = /^\s*\[\s*(.*?)\s*\]\s*$/.exec(label);
  return m ? (m[1] ?? '') : label;
}
