/**
 * Token picker (P10 §2): a modal on desktop, a bottom sheet on mobile. Search by symbol, name or
 * TA through `/v1/search`; a pasted TA shows the token at once (hidden tokens too, with a
 * warning). Without a query: "Your tokens" (by balance), "Verified", "Trending".
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  degenKeys,
  useBalances,
  useDebounced,
  useDegen,
  useTrending,
  useWallet,
} from '@degen/react';
import { DENOM } from '@degen/config';
import { shorten, taFromDenom } from '@degen/sdk';
import type { TokenWithStats } from '@degen/types';
import {
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Sheet,
  Skeleton,
  StencilLabel,
  cn,
  formatAmount,
  useIsMobile,
} from '@degen/ui';
import { Search } from 'lucide-react';
import { useSpoofCheck } from '../hooks/useSpoofCheck.ts';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import {
  NATIVE_TOKEN,
  isTradableDenom,
  parseDenomInput,
  toSwapToken,
  type SwapToken,
} from '../lib/tokens.ts';
import { TokenChip } from './TokenChip.tsx';

export interface TokenPickerProps {
  open: boolean;
  onClose: () => void;
  onSelect: (denom: string) => void;
  /** currently selected on this side (marked) */
  selected: string | null;
  /** selected on the other side (picking it flips the pair) */
  other: string | null;
  title?: string;
}

const SEARCH_DEBOUNCE_MS = 250;
const SECTION_LIMIT = 8;

/** Balances normalized to 18 decimals so tokens with different decimals sort together. */
const scaled = (amount: string, decimals: number) =>
  BigInt(amount) * 10n ** BigInt(Math.max(0, 18 - decimals));

function useVerifiedTokens() {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['swap', 'verified'],
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const page = await api.tokens({ sort: 'mcap', status: 'all', limit: 200 }, signal);
      return page.items.filter((t) => t.verified && !t.hidden);
    },
  });
}

/** Full token rows for search hits (badges need status/verified), shared with useToken's cache. */
function useTokensByTa(tas: string[]) {
  const { api } = useDegen();
  return useQueries({
    queries: tas.map((ta) => ({
      queryKey: degenKeys.token(ta),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.token(ta, signal),
      staleTime: 30_000,
    })),
  });
}

export function TokenPicker({
  open,
  onClose,
  onSelect,
  selected,
  other,
  title = 'Select a token',
}: TokenPickerProps) {
  const isMobile = useIsMobile();
  const [q, setQ] = useState('');
  const close = () => {
    setQ('');
    onClose();
  };
  const pick = (denom: string) => {
    setQ('');
    onSelect(denom);
  };
  const Frame = isMobile ? Sheet : Modal;
  return (
    <Frame open={open} onClose={close} title={title} eyebrow="[ SELECT ]" size="md">
      <div className="grid gap-3">
        <Input
          label="Search tokens"
          hideLabel
          placeholder="Symbol, name or token address"
          value={q}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          prefix={<Search size={16} strokeWidth={1.5} aria-hidden />}
          onChange={(e) => setQ(e.target.value)}
        />
        {open && <PickerBody query={q} onPick={pick} selected={selected} other={other} />}
      </div>
    </Frame>
  );
}

function PickerBody({
  query,
  onPick,
  selected,
  other,
}: {
  query: string;
  onPick: (denom: string) => void;
  selected: string | null;
  other: string | null;
}) {
  const trimmed = query.trim();
  const direct = parseDenomInput(trimmed);
  if (direct && direct !== DENOM.base) {
    return <DirectResult denom={direct} onPick={onPick} selected={selected} other={other} />;
  }
  if (trimmed)
    return <SearchResults q={trimmed} onPick={onPick} selected={selected} other={other} />;
  return <Sections onPick={onPick} selected={selected} other={other} />;
}

function DirectResult({
  denom,
  onPick,
  selected,
  other,
}: {
  denom: string;
  onPick: (denom: string) => void;
  selected: string | null;
  other: string | null;
}) {
  const meta = useTokenMeta(denom);
  const warning = useSpoofCheck(meta.token);
  if (meta.isLoading) return <Skeleton height={56} />;
  if (meta.notFound || !meta.token)
    return (
      <EmptyState
        compact
        phrase="No token at this address."
        hint="Check the address and paste it again."
      />
    );
  return (
    <ul className="grid gap-1" aria-label="Token">
      <TokenRow
        token={meta.token}
        onPick={onPick}
        selected={selected}
        other={other}
        notice={
          <>
            {meta.token.hidden && (
              <p className="m-0 text-12 text-wait">
                Hidden by moderators. Check the address before you trade.
              </p>
            )}
            {warning && <p className="m-0 text-12 text-down">{warning}</p>}
          </>
        }
      />
    </ul>
  );
}

function SearchResults({
  q,
  onPick,
  selected,
  other,
}: {
  q: string;
  onPick: (denom: string) => void;
  selected: string | null;
  other: string | null;
}) {
  const { api } = useDegen();
  const [debounced] = useDebounced(q, SEARCH_DEBOUNCE_MS);
  const search = useQuery({
    queryKey: ['swap', 'search', debounced],
    queryFn: ({ signal }) => api.search(debounced, signal),
    enabled: debounced.length > 0,
    staleTime: 15_000,
  });
  const tas = useMemo(
    () => (search.data ?? []).filter((r) => r.kind === 'token').map((r) => r.id),
    [search.data],
  );
  const rows = useTokensByTa(tas);
  const nativeHit =
    DENOM.display.toLowerCase().startsWith(q.toLowerCase()) ||
    NATIVE_TOKEN.name.toLowerCase().includes(q.toLowerCase());

  if (search.isError)
    return (
      <ErrorState compact message="Search is unavailable." onRetry={() => void search.refetch()} />
    );
  if (search.isLoading || debounced !== q) return <Skeleton height={56} />;
  const tokens = rows
    .map((r) => r.data)
    .filter((t): t is TokenWithStats => !!t && !t.hidden)
    .map(toSwapToken);
  if (!nativeHit && tokens.length === 0)
    return (
      <EmptyState
        compact
        phrase="No movement in the trench."
        hint="No token matches. Paste a token address."
      />
    );
  return (
    <ul className="grid gap-1" aria-label="Search results">
      {nativeHit && (
        <TokenRow token={NATIVE_TOKEN} onPick={onPick} selected={selected} other={other} />
      )}
      {tokens.map((t) => (
        <TokenRow key={t.denom} token={t} onPick={onPick} selected={selected} other={other} />
      ))}
    </ul>
  );
}

function Sections({
  onPick,
  selected,
  other,
}: {
  onPick: (denom: string) => void;
  selected: string | null;
  other: string | null;
}) {
  const wallet = useWallet();
  const { balances } = useBalances(wallet.address);
  const held = useMemo(
    () =>
      balances.filter(
        (c) => c.denom !== DENOM.base && isTradableDenom(c.denom) && c.amount !== '0',
      ),
    [balances],
  );
  const heldRows = useTokensByTa(
    held.map((c) => taFromDenom(c.denom)).filter((t): t is string => !!t),
  );
  const verified = useVerifiedTokens();
  const trending = useTrending('h24', SECTION_LIMIT);

  const balanceOf = useMemo(() => {
    const m = new Map<string, string>(balances.map((c) => [c.denom, c.amount]));
    return (denom: string) => m.get(denom) ?? null;
  }, [balances]);

  const yours: SwapToken[] = useMemo(() => {
    const list = heldRows
      .map((r) => r.data)
      .filter((t): t is TokenWithStats => !!t)
      .map(toSwapToken)
      .sort((a, b) => {
        const x = scaled(balanceOf(a.denom) ?? '0', a.decimals);
        const y = scaled(balanceOf(b.denom) ?? '0', b.decimals);
        return x === y ? 0 : x > y ? -1 : 1;
      });
    return [NATIVE_TOKEN, ...list];
  }, [heldRows, balanceOf]);

  const rowProps = { onPick, selected, other, balanceOf };
  return (
    <div className="grid max-h-[60vh] gap-4 overflow-y-auto pr-1">
      {wallet.address && (
        <Section title="Your tokens">
          {yours.map((t) => (
            <TokenRow key={t.denom} token={t} {...rowProps} />
          ))}
        </Section>
      )}
      <Section title="Verified">
        <TokenRow token={NATIVE_TOKEN} {...rowProps} />
        {verified.isLoading && <Skeleton height={48} />}
        {(verified.data ?? []).slice(0, SECTION_LIMIT).map((t) => (
          <TokenRow key={t.denom} token={toSwapToken(t)} {...rowProps} />
        ))}
      </Section>
      <Section title="Trending">
        {trending.isLoading && <Skeleton height={48} />}
        {trending.isError && (
          <ErrorState
            compact
            message="Trending is unavailable."
            onRetry={() => void trending.refetch()}
          />
        )}
        {!trending.isLoading && !trending.isError && trending.tokens.length === 0 && (
          <EmptyState compact phrase="Radio silent. Waiting for the first trade." />
        )}
        {trending.tokens.map((t) => (
          <TokenRow key={t.denom} token={toSwapToken(t)} {...rowProps} />
        ))}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-1" aria-label={title}>
      <StencilLabel tone="faint">{title}</StencilLabel>
      <ul className="grid gap-1">{children}</ul>
    </section>
  );
}

function TokenRow({
  token,
  onPick,
  selected,
  other,
  balanceOf,
  notice,
}: {
  token: SwapToken;
  onPick: (denom: string) => void;
  selected: string | null;
  other: string | null;
  balanceOf?: (denom: string) => string | null;
  notice?: ReactNode;
}) {
  const isSelected = token.denom === selected;
  const balance = balanceOf?.(token.denom) ?? null;
  return (
    <li>
      <button
        type="button"
        className={cn(
          'swap-row grid w-full gap-1 px-3 py-2 text-left',
          isSelected && 'swap-row--active',
        )}
        aria-pressed={isSelected}
        data-denom={token.denom}
        onClick={() => onPick(token.denom)}
      >
        <span className="flex items-center justify-between gap-3">
          <TokenChip token={token} size="md" showName />
          <span className="grid justify-items-end text-12 text-bone-faint">
            {balance !== null && (
              <span className="font-mono tabular text-bone-dim">
                {formatAmount(balance, token.decimals)}
              </span>
            )}
            {token.ta && <span className="font-mono">{shorten(token.ta)}</span>}
            {token.denom === other && <span className="mark">Other side</span>}
          </span>
        </span>
        {notice}
      </button>
    </li>
  );
}
