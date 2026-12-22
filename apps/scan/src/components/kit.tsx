/**
 * Small layout pieces of Scan pages, composed from @degen/ui: page heading, key/value grid, hash
 * with copy, in-app links, and lists that are tables on desktop and cards on mobile (P09 §1).
 * In-app links are plain `<a href="/…">`: the shell turns their clicks into router navigation.
 */
import type { ReactNode } from 'react';
import { addressKind } from '@degen/sdk';
import {
  AddressLabel,
  CopyButton,
  DataTable,
  EmptyState,
  ErrorState,
  Eyebrow,
  MonoValue,
  NotchedCard,
  Skeleton,
  cn,
  shortHash,
  useIsMobile,
  type Column,
} from '@degen/ui';

/** In-app path of any bech32 address we know: wallet, TA (token or collection) or validator. */
export function addressPath(address: string): string {
  const kind = addressKind(address);
  if (kind === 'ta') return `/token/${address}`;
  if (kind === 'valoper') return `/validator/${address}`;
  return `/address/${address}`;
}

export function PageHead({
  mark,
  title,
  sub,
  actions,
}: {
  mark: string;
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="scan-head">
      <div className="min-w-0">
        <Eyebrow>{mark}</Eyebrow>
        <h1
          className={cn('scan-head__title', typeof title !== 'string' && 'scan-head__title--rich')}
        >
          {title}
        </h1>
        {sub && <div className="pt-1 text-14 text-bone-dim">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Section({
  title,
  actions,
  flush,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <NotchedCard title={title} actions={actions} flush={flush} className={cn('mb-gap', className)}>
      {children}
    </NotchedCard>
  );
}

export interface KVItem {
  label: string;
  value: ReactNode;
}

/** Key/value grid: two columns on desktop, stacked on mobile. */
export function KV({ items }: { items: Array<KVItem | null | false> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-gap-lg md:grid-cols-[minmax(120px,200px)_1fr]">
      {items
        .filter((i): i is KVItem => !!i)
        .map((i) => (
          <div key={i.label} className="contents">
            <dt className="scan-id__label pt-2 md:py-2.5">{i.label}</dt>
            <dd className="min-w-0 border-b border-line pb-2 text-14 text-bone break-words md:py-2">
              {i.value}
            </dd>
          </div>
        ))}
    </dl>
  );
}

/** Hash shortened on screen, full in the title, with copy; optional in-app link. */
export function Hash({
  value,
  to,
  full,
  short,
}: {
  value: string;
  to?: string;
  full?: boolean;
  /** tight table cells: 6 + 4 characters */
  short?: boolean;
}) {
  const text = full ? value : short ? shortHash(value, 6, 4) : shortHash(value, 8, 6);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      {to ? (
        <a href={to} className="dg-mono min-w-0 text-chem break-all hover:underline" title={value}>
          {text}
        </a>
      ) : full ? (
        // a full hash wraps on narrow screens (MonoValue keeps numbers on one line)
        <span className="dg-mono min-w-0 break-all" title={value}>
          {text}
        </span>
      ) : (
        <MonoValue title={value}>{text}</MonoValue>
      )}
      <CopyButton value={value} label="Copy hash" />
    </span>
  );
}

/** Address with name, copy and an in-app link to the right page for its kind. */
export function Addr({ address, name }: { address: string; name?: string | null }) {
  return (
    <AddressLabel
      address={address}
      name={name}
      kind={addressKind(address) === 'ta' ? 'ta' : 'address'}
      href={addressPath(address)}
    />
  );
}

export function InLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a href={to} className="text-chem hover:underline">
      {children}
    </a>
  );
}

export function Loading({ lines = 4 }: { lines?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} height={18} />
      ))}
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Could not load this data.';
  return <ErrorState message={message} onRetry={onRetry} />;
}

export function NotFound({ what, hint }: { what: string; hint?: ReactNode }) {
  return (
    <EmptyState
      phrase={`No ${what} here.`}
      hint={hint ?? 'Check the value, or wait a few seconds: the indexer may still be catching up.'}
    />
  );
}

export interface RowsProps<T> {
  label: string;
  rows: T[] | null | undefined;
  rowKey: (row: T) => string;
  columns: Array<Column<T>>;
  /** mobile card body */
  card: (row: T) => ReactNode;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: string;
  onEndReached?: () => void;
  height?: number | string;
}

/** DataTable on desktop, a list of cards on mobile (P09 §1). */
export function Rows<T>({
  label,
  rows,
  rowKey,
  columns,
  card,
  loading,
  error,
  onRetry,
  empty,
  onEndReached,
  height,
}: RowsProps<T>) {
  const mobile = useIsMobile();
  if (!mobile)
    return (
      <DataTable
        label={label}
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        loading={loading}
        error={error ? (error instanceof Error ? error.message : 'Could not load') : undefined}
        onRetry={onRetry}
        empty={empty ? <EmptyState phrase={empty} compact /> : undefined}
        onEndReached={onEndReached}
        height={height}
        manualSort
      />
    );
  if (error) return <LoadError error={error} onRetry={onRetry} />;
  if (loading && !rows?.length) return <Loading />;
  if (!rows?.length) return <EmptyState phrase={empty} compact />;
  return (
    <ul aria-label={label} className="flex flex-col gap-2" data-testid="cards">
      {rows.map((r) => (
        <li key={rowKey(r)} className="scan-card p-3 text-14">
          {card(r)}
        </li>
      ))}
    </ul>
  );
}

/** One labelled line inside a mobile card. */
export function CardLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="text-12 uppercase tracking-wide text-bone-faint">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  );
}
