/**
 * Explanations of the risk flags (P12 §2), worded from the indexer rules (P06 §3). Shown as tooltips
 * on the RiskPanel; the full write-up lives in Docs → Products → Screener.
 */
import type { RiskKey } from '@degen/ui';
import { links } from '@degen/sdk/links';

export const RISK_HINTS: Record<RiskKey, string> = {
  creatorPct:
    'Share of the circulating supply (total minus burned) held by the creator address right now.',
  top10Pct:
    'Share held by the 10 largest holders. The curve, pools, burn and other module accounts are not counted.',
  snipers:
    'Wallets other than the creator that bought in the first blocks after creation (2 by default), and the share they still hold.',
  insidersPct:
    'Share held by wallets whose first incoming transfer came from the creator. Unknown for tokens without a creator.',
  bundlePct:
    'Tokens bought in the creation block by wallets that share a first funder, as a share of the supply.',
  creatorSold: 'Whether the creator address has sold any of this token, on the curve or in a pool.',
};

/** Docs page that explains every metric and flag (P16 owns the page). */
export function riskDocsHref(): string {
  return links().docs('products/screener#risk-flags');
}
