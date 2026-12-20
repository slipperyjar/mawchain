/**
 * Metrics block of the token page (P12 §2): price, liquidity, mcap, holders, change over the four
 * windows, then txns (buys/sells), volume (buy/sell) and makers (buyers/sellers) for one window.
 */
import { useState, type ReactNode } from 'react';
import { DENOM, SIM_USD_RATE } from '@degen/config';
import type { TokenWithStats, Window } from '@degen/types';
import {
  Badge,
  Change,
  Compact,
  DepthBar,
  NotchedCard,
  Price,
  ProgressBar,
  formatCount,
  formatPrice,
  mulDec,
} from '@degen/ui';
import { WINDOWS } from '../TokenListView';
import { WINDOW_LABEL } from '../TokenTable';
import { makersSplit, volumeSplit } from '../../lib/metrics';

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border border-line bg-mud-900 px-2.5 py-2">
      <dt className="mark">{label}</dt>
      <dd className="m-0 font-mono tabular text-16 text-bone">{children}</dd>
    </div>
  );
}

export function TokenMetrics({ token }: { token: TokenWithStats }) {
  const [w, setW] = useState<Window>('h24');
  const s = token.stats;
  const usd = s.priceUsdSim ?? (SIM_USD_RATE ? mulDec(s.priceQuote, SIM_USD_RATE) : null);
  const vol = volumeSplit(s, w);
  const makers = makersSplit(s, w);
  const tx = s.txns[w];
  return (
    <NotchedCard title="Metrics" aria-label="Token metrics">
      <dl className="m-0 grid grid-cols-2 gap-1.5">
        <Cell label={`Price, ${DENOM.display}`}>
          <Price value={s.priceQuote} roll />
          {usd && (
            <span className="ml-1 text-12 text-bone-dim">
              ${formatPrice(usd)} <Badge kind="SIM" />
            </span>
          )}
        </Cell>
        <Cell label="Liquidity">
          <Compact value={s.liquidityQuote} suffix={DENOM.display} />
        </Cell>
        <Cell label="MCap">
          <Compact value={s.mcapQuote} suffix={DENOM.display} />
        </Cell>
        <Cell label="Holders">{formatCount(s.holders)}</Cell>
      </dl>
      <div
        className="mt-1.5 grid grid-cols-4 gap-1.5"
        role="group"
        aria-label="Price change by window"
      >
        {WINDOWS.map((win) => (
          <button
            key={win}
            type="button"
            onClick={() => setW(win)}
            aria-pressed={w === win}
            className={
              w === win
                ? 'flex flex-col items-center gap-0.5 border border-chem bg-chem-soft py-1.5'
                : 'flex flex-col items-center gap-0.5 border border-line bg-mud-900 py-1.5 hover:border-line-strong'
            }
          >
            <span className="mark">{WINDOW_LABEL[win]}</span>
            <Change value={s.change[win]} />
          </button>
        ))}
      </div>
      {s.curve && token.status === 'curve' && (
        <div className="mt-3">
          <ProgressBar valueBps={s.curve.progressBps} complete={s.curve.complete} />
        </div>
      )}
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="mark">Flow, last {WINDOW_LABEL[w]}</span>
        <span className="text-12 text-bone-faint">Pick a window above</span>
      </div>
      <div className="mt-2 grid gap-2.5">
        <div>
          <div className="mb-1 flex justify-between text-12 text-bone-dim">
            <span>Txns</span>
            <span className="font-mono tabular">{formatCount(tx.buys + tx.sells)}</span>
          </div>
          <DepthBar buy={tx.buys} sell={tx.sells} compact={false} />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-12 text-bone-dim">
            <span>Volume</span>
            <Compact value={s.volumeQuote[w]} suffix={DENOM.display} />
          </div>
          {vol ? (
            <DepthBar buy={vol.buy} sell={vol.sell} buyLabel="Buy" sellLabel="Sell" />
          ) : (
            <p className="m-0 text-12 text-bone-faint">
              Buy/sell split appears with the next update.
            </p>
          )}
        </div>
        <div>
          <div className="mb-1 flex justify-between text-12 text-bone-dim">
            <span>Makers</span>
            <span className="font-mono tabular">{formatCount(s.makers[w])}</span>
          </div>
          {makers ? (
            <DepthBar
              buy={makers.buy}
              sell={makers.sell}
              buyLabel="Buyers"
              sellLabel="Sellers"
              compact={false}
            />
          ) : (
            <p className="m-0 text-12 text-bone-faint">
              Buyer/seller split appears with the next update.
            </p>
          )}
        </div>
      </div>
    </NotchedCard>
  );
}
