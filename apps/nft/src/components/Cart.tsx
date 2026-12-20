/**
 * The sweep cart (P15 §2): lines, the total with its breakdown (royalty and market fee are paid
 * out of the price, shown for information), and one atomic Buy. Before signing, the cart is
 * rebuilt from the chain; when anything changed the buyer sees why and confirms the new total.
 * Rendered as a bottom sheet (any page) and as the `/cart` page.
 */
import { DENOM } from '@degen/config';
import { useWallet } from '@degen/react';
import { Button, EmptyState, IconButton, MonoValue, Sheet, cleanText, cn, toast } from '@degen/ui';
import { useRouterState } from '@tanstack/react-router';
import { ShoppingCart, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useMarketFeeBps } from '../hooks/useChainParams';
import { useCheckout } from '../hooks/useCheckout';
import { cartTotal, MAX_CART, rebuildNotice } from '../lib/cart';
import { errorLine } from '../lib/errors';
import { sweepBreakdown } from '../lib/fees';
import { fmtDegen } from '../lib/money';
import { useCart } from '../state/cart';
import { useUi } from '../state/ui';
import { LinkButton } from './LinkButton';
import { lotLabel, NftImage } from './NftImage';

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={strong ? 'text-bone' : 'text-13 text-bone-faint'}>{label}</span>
      <MonoValue className={strong ? 'text-18 text-bone' : 'text-13 text-bone-dim'}>
        {value} {DENOM.display}
      </MonoValue>
    </div>
  );
}

export function CartPanel({ onDone }: { onDone?: () => void }) {
  const lines = useCart((s) => s.lines);
  const remove = useCart((s) => s.remove);
  const setLines = useCart((s) => s.set);
  const clear = useCart((s) => s.clear);
  const wallet = useWallet();
  const feeBps = useMarketFeeBps();
  const { checkout, busy, checking } = useCheckout();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const total = cartTotal(lines);
  const split = useMemo(
    () =>
      feeBps === null
        ? null
        : sweepBreakdown(
            lines.map((l) => ({ price: BigInt(l.price), royaltyBps: l.royaltyBps })),
            feeBps,
          ),
    [lines, feeBps],
  );
  const balance = wallet.balance !== null ? BigInt(wallet.balance) : null;
  const short = balance !== null && balance < total;

  const buy = async () => {
    setError(null);
    setNotice(null);
    try {
      const r = await checkout(lines);
      if (r.status === 'rebuilt') {
        setLines(r.rebuild.lines);
        setNotice(rebuildNotice(r.rebuild) ?? 'Nothing left to buy: every listing is gone.');
        return;
      }
      const bought = new Set(r.lines.map((l) => l.listingId));
      setLines(useCart.getState().lines.filter((l) => !bought.has(l.listingId)));
      toast.success(`Bought ${r.lines.length} ${r.lines.length === 1 ? 'NFT' : 'NFTs'}`, {
        description: r.lines
          .slice(0, 5)
          .map((l) => cleanText(l.name, 40) || `#${l.nftId}`)
          .join(', '),
        action: wallet.address
          ? { label: 'View in profile', href: `/u/${wallet.address}` }
          : undefined,
      });
      onDone?.();
    } catch (e) {
      setError(errorLine(e));
    }
  };

  if (lines.length === 0) {
    return (
      <EmptyState
        compact
        phrase="Cart is empty. Hold the line."
        hint="Add listed items from a collection, or sweep the floor."
        action={notice ? <p className="text-13 text-wait">{notice}</p> : undefined}
      />
    );
  }

  return (
    <div className="grid gap-4">
      <ul className="grid gap-2" aria-label="Cart">
        {lines.map((l) => {
          const name = cleanText(l.name, 64) || `#${l.nftId}`;
          return (
            <li
              key={l.listingId}
              className="flex items-center gap-3 border border-line bg-mud-900 p-2"
            >
              <NftImage src={l.image} id={l.nftId} alt={name} className="w-12 shrink-0" />
              <div className="min-w-0 flex-1">
                <a
                  href={`/c/${l.collection}/${l.nftId}`}
                  className="block truncate text-14 text-bone no-underline hover:text-chem"
                >
                  {name}
                </a>
                <span className="mark block truncate">
                  {lotLabel(l.nftId)} · {cleanText(l.collectionName, 40)}
                </span>
              </div>
              <MonoValue className="text-14 text-bone">{fmtDegen(l.price)}</MonoValue>
              <IconButton label={`Remove ${name}`} size="sm" onClick={() => remove(l.listingId)}>
                <X size={16} strokeWidth={1.5} />
              </IconButton>
            </li>
          );
        })}
      </ul>
      <div className="grid gap-1 border-t border-line pt-3">
        <Row label={`${lines.length} / ${MAX_CART} items`} value={fmtDegen(total)} strong />
        {split && (
          <>
            <Row label="Royalty to creators (from the price)" value={fmtDegen(split.royalty)} />
            <Row label="Market fee (from the price)" value={fmtDegen(split.fee)} />
            <Row label="Sellers receive" value={fmtDegen(split.seller)} />
          </>
        )}
        <p className="m-0 text-12 text-bone-faint">
          One transaction: every listing is bought or none is. Network fee is extra.
        </p>
      </div>
      {notice && (
        <p role="status" className="m-0 border border-wait bg-wait-soft p-2 text-13 text-bone">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-13 text-down">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="buy"
          size="lg"
          className="flex-1"
          loading={busy}
          disabled={short}
          onClick={() => void buy()}
        >
          {checking
            ? 'Checking listings…'
            : short
              ? `Not enough ${DENOM.display}`
              : `Buy ${lines.length} for ${fmtDegen(total)} ${DENOM.display}`}
        </Button>
        <Button variant="ghost" onClick={() => clear()} disabled={busy}>
          Clear
        </Button>
      </div>
    </div>
  );
}

export function CartSheet() {
  const open = useUi((s) => s.cartOpen);
  const setOpen = useUi((s) => s.setCartOpen);
  const count = useCart((s) => s.lines.length);
  return (
    <Sheet
      open={open}
      onClose={() => setOpen(false)}
      title="Sweep cart"
      eyebrow={`[ CART ${count} ]`}
    >
      <CartPanel onDone={() => setOpen(false)} />
    </Sheet>
  );
}

/** The counter bar above the mobile tab bar while the cart has lines (hidden on `/cart`). */
export function CartBar() {
  const lines = useCart((s) => s.lines);
  const open = useUi((s) => s.cartOpen);
  const setOpen = useUi((s) => s.setCartOpen);
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (lines.length === 0 || open || path === '/cart') return null;
  return (
    <div className="nft-cart-bar fixed inset-x-0 z-30 px-3 md:bottom-4 md:left-auto md:right-4 md:w-[360px] md:px-0">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'notch flex w-full items-center justify-between gap-3 border border-chem bg-mud-850 px-4 py-3 text-left',
          'shadow-stamp transition-colors hover:bg-mud-800',
        )}
      >
        <span className="flex items-center gap-2">
          <ShoppingCart size={18} strokeWidth={1.5} className="text-chem" aria-hidden />
          <span className="mark text-chem">[ CART {lines.length} ]</span>
        </span>
        <MonoValue className="text-16 text-bone">
          {fmtDegen(cartTotal(lines))} {DENOM.display}
        </MonoValue>
        <span className="text-14 font-semibold text-bone">Review</span>
      </button>
    </div>
  );
}

export function CartLink() {
  const count = useCart((s) => s.lines.length);
  return (
    <LinkButton href="/cart" variant="ghost" size="sm" icon={<ShoppingCart size={14} />}>
      Cart{count ? ` (${count})` : ''}
    </LinkButton>
  );
}
