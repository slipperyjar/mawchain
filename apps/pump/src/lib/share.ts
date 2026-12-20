/** "Share on X" intent (no X SDK, no tracking): text plus the canonical Pump link (02 §8). */
import { BRAND } from '@degen/config';
import { links } from '@degen/sdk';

export const X_INTENT_URL = 'https://x.com/intent/post';

export function shareOnXUrl(p: { ta: string; symbol: string; name: string }): string {
  const url = links().pump.token(p.ta);
  const text = `Just deployed $${p.symbol} (${p.name}) on ${BRAND.short} Pump. Testnet coin, no value.`;
  return `${X_INTENT_URL}?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}
