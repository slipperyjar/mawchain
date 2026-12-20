/**
 * Live position in the token (P13 §3): balance, average entry, value, unrealized and realized PnL
 * (DEGEN and %), invested and withdrawn. Moves the moment a trade is sent (pending), settles when
 * the indexer reports it. Money stays BigInt; DEGEN values are shown from base units.
 */
import { DENOM } from '@degen/config';
import type { Address } from '@degen/types';
import { Amount, Badge, Change, Price, cn } from '@degen/ui';
import { pctOf, positionView, type PositionState } from '../../lib/position';
import { useTrading } from '../../terminal/context';

export interface PositionPanelProps {
  symbol: string;
  decimals: number;
  price: string | null;
  total: PositionState;
  perWallet: ReadonlyMap<Address, PositionState>;
  pending: number;
  className?: string;
}

function Pnl({ value, pct }: { value: bigint; pct: string | null }) {
  const tone = value > 0n ? 'up' : value < 0n ? 'down' : undefined;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <Amount value={value} decimals={DENOM.exponent} symbol={DENOM.display} tone={tone} />
      {pct !== null && <Change value={pct} />}
    </span>
  );
}

export function PositionPanel({
  symbol,
  decimals,
  price,
  total,
  perWallet,
  pending,
  className,
}: PositionPanelProps) {
  const st = useTrading();
  const v = positionView(total, price, decimals);
  const labelOf = (a: Address) =>
    st.wallets.find((w) => w.address === a)?.label ?? `${a.slice(0, 10)}…`;
  const holders = [...perWallet].filter(([, p]) => p.balance > 0n || p.buys > 0);
  // realized PnL against the cost of what was sold (proceeds − realized)
  const costSold = v.sold - v.realized;
  const realizedPct = costSold > 0n && v.sells > 0 ? pctOf(v.realized, costSold) : null;
  return (
    <section
      className={cn('grid gap-2 border border-line bg-mud-900 p-3', className)}
      aria-label="Position"
      data-testid="position-panel"
    >
      <header className="flex items-center gap-2">
        <h2 className="mark">[ POSITION ]</h2>
        {pending > 0 && <Badge tone="wait">{pending} PENDING</Badge>}
      </header>
      {v.bought === 0n && v.balance === 0n ? (
        <p className="text-13 text-bone-dim">No trades in this token yet.</p>
      ) : (
        <dl className="dg-kv">
          <div className="dg-kv__row">
            <dt>Balance</dt>
            <dd data-testid="position-balance">
              <Amount value={v.balance} decimals={decimals} symbol={symbol} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Avg entry</dt>
            <dd>{v.balance > 0n ? <Price value={v.avgCost} unit="DEGEN" /> : '—'}</dd>
          </div>
          <div className="dg-kv__row">
            <dt>Value</dt>
            <dd>
              <Amount value={v.value} decimals={DENOM.exponent} symbol={DENOM.display} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Unrealized</dt>
            <dd>
              <Pnl value={v.unrealized} pct={v.unrealizedPct} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Realized</dt>
            <dd>
              <Pnl value={v.realized} pct={realizedPct} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Total PnL</dt>
            <dd>
              <Pnl value={v.realized + v.unrealized} pct={v.totalPct} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Invested</dt>
            <dd>
              <Amount value={v.bought} decimals={DENOM.exponent} symbol={DENOM.display} />
            </dd>
          </div>
          <div className="dg-kv__row">
            <dt>Withdrawn</dt>
            <dd>
              <Amount value={v.sold} decimals={DENOM.exponent} symbol={DENOM.display} />
            </dd>
          </div>
        </dl>
      )}
      {holders.length > 1 && (
        <ul className="grid gap-1 border-t border-line pt-2 text-12">
          {holders.map(([a, p]) => {
            const w = positionView(p, price, decimals);
            return (
              <li key={a} className="flex items-baseline gap-2">
                <span className="flex-1 truncate text-bone-dim">{labelOf(a)}</span>
                <Amount value={p.balance} decimals={decimals} symbol={symbol} />
                <Amount
                  value={w.unrealized + w.realized}
                  decimals={DENOM.exponent}
                  symbol={DENOM.display}
                  tone={
                    w.unrealized + w.realized > 0n
                      ? 'up'
                      : w.unrealized + w.realized < 0n
                        ? 'down'
                        : 'dim'
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
