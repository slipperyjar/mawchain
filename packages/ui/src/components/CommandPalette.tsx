import {
  FloatingFocusManager,
  FloatingOverlay,
  FloatingPortal,
  useDismiss,
  useFloating,
  useInteractions,
  useRole,
} from '@floating-ui/react';
import type { SearchResult } from '@degen/types';
import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useHotkey } from '../hooks/useHotkey';
import { cn } from '../lib/cn';
import { links } from '../lib/links';
import { cleanText } from '../lib/sanitize';
import { Spinner } from './Button';
import { TokenAvatar } from './labels';

export type SearchFn = (query: string, signal: AbortSignal) => Promise<SearchResult[]>;

const KIND_LABEL: Record<SearchResult['kind'], string> = {
  token: 'Tokens',
  address: 'Addresses',
  name: 'Names',
  tx: 'Transactions',
  block: 'Blocks',
  collection: 'Collections',
  pool: 'Pools',
};
const KIND_ORDER: Array<SearchResult['kind']> = [
  'token',
  'name',
  'address',
  'collection',
  'pool',
  'tx',
  'block',
];

/** Default canonical destination per result kind (02 §8). Apps may override (e.g. tokens → own page). */
export function defaultSearchHref(r: SearchResult): string {
  const l = links();
  switch (r.kind) {
    case 'token':
      return l.scan.token(r.id);
    case 'address':
      return l.scan.address(r.id);
    case 'tx':
      return l.scan.tx(r.id);
    case 'block':
      return l.scan.block(Number(r.id));
    case 'name':
      return l.names(r.id);
    case 'collection':
      return l.nft.collection(r.id);
    case 'pool':
      return l.swap.pool(Number(r.id));
  }
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** async search from the app (SDK `api.search`); aborted when the query changes */
  search: SearchFn;
  /** where a result leads; default `defaultSearchHref` */
  hrefFor?: (r: SearchResult) => string;
  /** called instead of navigation (SPA routers) */
  onSelect?: (r: SearchResult) => void;
  /** register ⌘K / Ctrl+K (default true) */
  hotkey?: boolean;
  placeholder?: string;
}

const DEBOUNCE_MS = 180;

/** Global search ⌘K: tokens, addresses, names, txs, blocks, collections, pools (P07 §3). */
export function CommandPalette({
  open,
  onOpenChange,
  search,
  hrefFor = defaultSearchHref,
  onSelect,
  hotkey = true,
  placeholder = 'Search token, address, name, tx…',
}: CommandPaletteProps) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId().replace(/:/g, '');
  const inputRef = useRef<HTMLInputElement>(null);

  useHotkey(
    'k',
    (e) => {
      e.preventDefault();
      onOpenChange(!open);
    },
    { enabled: hotkey },
  );

  const { refs, context } = useFloating({ open, onOpenChange });
  const { getFloatingProps } = useInteractions([
    useDismiss(context),
    useRole(context, { role: 'dialog' }),
  ]);

  useEffect(() => {
    if (!open) {
      setQ('');
      setResults(null);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    const query = q.trim();
    if (!open || query.length < 2) {
      setResults(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(() => {
      search(query, ctrl.signal)
        .then((r) => {
          if (ctrl.signal.aborted) return;
          setResults(r);
          setError(null);
          setActive(0);
        })
        .catch((e: unknown) => {
          if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'Search failed');
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [q, open, search]);

  const ordered = useMemo(
    () =>
      (results ?? [])
        .slice()
        .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)),
    [results],
  );

  const choose = (r: SearchResult) => {
    onOpenChange(false);
    if (onSelect) onSelect(r);
    else window.location.assign(hrefFor(r));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') setActive((i) => Math.min(ordered.length - 1, i + 1));
    else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
    else if (e.key === 'Enter' && ordered[active]) choose(ordered[active]);
    else return;
    e.preventDefault();
  };

  let lastKind: SearchResult['kind'] | null = null;
  return (
    <FloatingPortal>
      {open && (
        <FloatingOverlay lockScroll className="dg-overlay dg-overlay--palette">
          <div className="dg-overlay__scrim" />
          <FloatingFocusManager context={context} modal initialFocus={inputRef}>
            <div
              ref={refs.setFloating}
              className="dg-palette"
              aria-label="Search"
              {...getFloatingProps()}
            >
              <div className="dg-palette__bar">
                <Search size={18} strokeWidth={1.5} aria-hidden />
                <input
                  ref={inputRef}
                  className="dg-palette__input"
                  role="combobox"
                  aria-expanded={ordered.length > 0}
                  aria-controls={listId}
                  aria-activedescendant={ordered[active] ? `${listId}-${active}` : undefined}
                  aria-autocomplete="list"
                  placeholder={placeholder}
                  value={q}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={onKeyDown}
                />
                {loading ? <Spinner label="Searching" /> : <kbd className="dg-kbd">ESC</kbd>}
              </div>
              <ul id={listId} role="listbox" className="dg-palette__list" aria-label="Results">
                {ordered.map((r, i) => {
                  const header = r.kind !== lastKind ? KIND_LABEL[r.kind] : null;
                  lastKind = r.kind;
                  return (
                    <li key={`${r.kind}:${r.id}`} role="presentation">
                      {header && (
                        <div className="dg-palette__group dg-mark" role="presentation">
                          {header}
                        </div>
                      )}
                      <div
                        id={`${listId}-${i}`}
                        role="option"
                        aria-selected={i === active}
                        className={cn(
                          'dg-palette__item',
                          i === active && 'dg-palette__item--active',
                        )}
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(r)}
                      >
                        {r.kind === 'token' || r.kind === 'collection' ? (
                          <TokenAvatar src={r.image} seed={r.id} size={24} />
                        ) : (
                          <span className="dg-palette__kind dg-mono">
                            {r.kind.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <span className="dg-palette__label">{cleanText(r.label, 48)}</span>
                        {r.sub && (
                          <span className="dg-palette__sub dg-mono">{cleanText(r.sub, 48)}</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {error && (
                <p className="dg-palette__note dg-tone--down" role="alert">
                  {error}
                </p>
              )}
              {!error && results && results.length === 0 && (
                <p className="dg-palette__note">
                  No movement in the trench. Try a TA, address or name.
                </p>
              )}
              {!results && !error && (
                <p className="dg-palette__note">
                  Type at least 2 characters. Paste a TA, address, tx hash or name.
                </p>
              )}
            </div>
          </FloatingFocusManager>
        </FloatingOverlay>
      )}
    </FloatingPortal>
  );
}
