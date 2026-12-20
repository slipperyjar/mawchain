/** Top-bar button of the trading wallets: create, unlock, or the active wallet with its balance. */
import { ChevronDown, Lock, Plus, Wallet } from 'lucide-react';
import { DENOM } from '@degen/config';
import { Button, cn, formatAmount } from '@degen/ui';
import { useBalancesOf } from '../data/balances';
import { useUi } from '../state/ui';
import { useTrading } from '../terminal/context';

export function TradingChip() {
  const st = useTrading();
  const openWallet = useUi((s) => s.openWallet);
  const open = () => openWallet({ kind: 'manage' });
  const ids = st.multi ? st.multiIds : st.activeId ? [st.activeId] : [];
  const selected = st.wallets.filter((w) => ids.includes(w.id));
  const balances = useBalancesOf(selected.map((w) => w.address));

  if (st.status === 'loading') return null;
  if (st.status === 'empty' || st.status === 'unavailable')
    return (
      <Button
        size="sm"
        variant="secondary"
        icon={<Plus size={14} strokeWidth={1.5} />}
        onClick={open}
      >
        <span className="hidden md:inline">Trading wallet</span>
        <span className="md:hidden">Wallet</span>
      </Button>
    );
  if (st.status === 'locked')
    return (
      <Button
        size="sm"
        variant="secondary"
        icon={<Lock size={14} strokeWidth={1.5} />}
        onClick={open}
      >
        Unlock
      </Button>
    );

  let total = 0n;
  let known = selected.length > 0;
  for (const w of selected) {
    const b = balances.get(w.address)?.of(DENOM.base);
    if (b === null || b === undefined) known = false;
    else total += b;
  }
  const label = st.multi ? `${selected.length} wallets` : (selected[0]?.label ?? 'Pick wallet');
  return (
    <button
      type="button"
      className={cn('dg-walletbtn')}
      onClick={open}
      aria-label={`Trading wallet ${label}`}
      data-testid="trading-chip"
    >
      <Wallet size={14} strokeWidth={1.5} aria-hidden className="text-chem" />
      {known && (
        <span className="dg-walletbtn__bal dg-mono">
          {formatAmount(total, DENOM.exponent, { compact: true })}{' '}
          <span className="dg-unit">{DENOM.display}</span>
        </span>
      )}
      <span className="dg-walletbtn__who hidden md:inline">{label}</span>
      <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
    </button>
  );
}
