/**
 * One live Pulse column (P13 §2): REST snapshot plus `pulse:{col}` upserts (through `usePulse`),
 * the column's own filters and quick-buy preset, virtualized cards, a flash on new trades, and a
 * pause while the mouse is over the list with a "{n} new" button. Every token shown feeds the warm
 * router source, so its quick buy quotes from memory.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { usePulse } from '@degen/react';
import type { PulseColumn, TokenStats, TokenWithStats } from '@degen/types';
import {
  BoltIcon,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LiveDot,
  Skeleton,
  useFlashKeys,
  useNow,
  type RiskThresholds,
} from '@degen/ui';
import {
  COLUMN_TITLE,
  activeFilterCount,
  compareInColumn,
  matchesFilter,
  serverFilters,
  type ColumnConfig,
} from '../lib/pulse-filters';
import { isBuyPreset } from '../lib/presets';
import { useSocketLive } from '../data/live';
import { useTerminal } from '../terminal/context';
import { PulseCard } from './PulseCard';

const CARD_H = 104;
const FLASH_MS = 600;

/** Tone of the trades between two stats snapshots, or null when none happened. */
export function tradeTone(prev: TokenStats | undefined, next: TokenStats): 'up' | 'down' | null {
  if (!prev || next.updatedAt <= prev.updatedAt) return null;
  const b = next.txns.h24.buys - prev.txns.h24.buys;
  const s = next.txns.h24.sells - prev.txns.h24.sells;
  if (b <= 0 && s <= 0) return null;
  return b >= s ? 'up' : 'down';
}

export interface PulseColumnViewProps {
  col: PulseColumn;
  config: ColumnConfig;
  boosted: ReadonlySet<string>;
  risk: RiskThresholds;
  onConfig: (c: ColumnConfig) => void;
  onOpenFilters: () => void;
  /** hide the header title (mobile tabs carry it) */
  compactHeader?: boolean;
  onCount?: (n: number) => void;
}

export function PulseColumnView({
  col,
  config,
  boosted,
  risk,
  onConfig,
  onOpenFilters,
  compactHeader,
  onCount,
}: PulseColumnViewProps) {
  const { source } = useTerminal();
  const live = useSocketLive();
  const f = config.filters;
  const server = useMemo(() => serverFilters(f), [f]);
  const { tokens, isLoading, error, refetch } = usePulse(col, server);
  const clocked = f.minAgeMin !== undefined || f.maxAgeMin !== undefined;
  const now = useNow(clocked ? 1000 : 60_000);

  const visible = useMemo(
    () =>
      tokens
        .filter((t) => t.ta && matchesFilter(t, f, now))
        .sort((a, b) => compareInColumn(col, a, b)),
    [tokens, f, now, col],
  );

  // feed the warm router source; tokens on screen are live through `pulse:{col}`
  useEffect(() => {
    for (const t of tokens) if (t.ta) source.ingestStats(t.ta, t.stats);
  }, [tokens, source]);
  const tasKey = visible.map((t) => t.ta).join('|');
  useEffect(() => {
    const rel = (tasKey ? tasKey.split('|') : []).map((ta) => source.holdToken(ta));
    return () => {
      for (const r of rel) r();
    };
  }, [tasKey, source]);

  // pause on hover: keep the order, keep updating the numbers, count what arrives meanwhile
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const lastKnown = useRef(new Map<string, TokenWithStats>());
  for (const t of tokens) if (t.ta) lastKnown.current.set(t.ta, t);
  const liveMap = useMemo(() => new Map(visible.map((t) => [t.ta as string, t])), [visible]);
  const list = useMemo(() => {
    if (!frozen) return visible;
    return frozen.flatMap((ta) => {
      const t = liveMap.get(ta) ?? lastKnown.current.get(ta);
      return t ? [t] : [];
    });
  }, [frozen, visible, liveMap]);
  const newCount = useMemo(() => {
    if (!frozen) return 0;
    const set = new Set(frozen);
    return visible.filter((t) => !set.has(t.ta as string)).length;
  }, [frozen, visible]);

  useEffect(() => onCount?.(visible.length), [visible.length, onCount]);

  // flash on trades, slide-in for new cards
  const prevStats = useRef(new Map<string, TokenStats>());
  const [flash, setFlash] = useState<ReadonlyMap<string, 'up' | 'down'>>(() => new Map());
  useEffect(() => {
    const tones = new Map<string, 'up' | 'down'>();
    for (const t of visible) {
      const ta = t.ta as string;
      const tone = tradeTone(prevStats.current.get(ta), t.stats);
      if (tone) tones.set(ta, tone);
      prevStats.current.set(ta, t.stats);
    }
    if (tones.size === 0) return;
    setFlash(tones);
    const id = setTimeout(() => setFlash(new Map()), FLASH_MS);
    return () => clearTimeout(id);
  }, [visible]);
  const fresh = useFlashKeys(
    list.map((t) => t.ta as string),
    FLASH_MS,
  );

  const scroller = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: list.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => CARD_H,
    overscan: 6,
    getItemKey: (i) => list[i]?.ta ?? i,
  });

  const [presetDraft, setPresetDraft] = useState(config.preset);
  useEffect(() => setPresetDraft(config.preset), [config.preset]);
  const filterCount = activeFilterCount(f);

  return (
    <section
      className="pulse-col"
      aria-label={COLUMN_TITLE[col]}
      data-testid={`pulse-col-${col}`}
      data-count={visible.length}
    >
      <header className="flex items-center gap-2 border-b border-line px-2 py-1.5">
        {!compactHeader && (
          <h2 className="font-display text-14 uppercase tracking-mark text-bone">
            {COLUMN_TITLE[col]}
          </h2>
        )}
        <LiveDot status={error ? 'offline' : live} size="sm" />
        <span className="mark">{visible.length}</span>
        {frozen && (
          <span className="mark text-wait" aria-live="polite">
            paused{newCount > 0 ? ` · ${newCount} new` : ''}
          </span>
        )}
        <form
          className="ml-auto w-[104px]"
          onSubmit={(e) => {
            e.preventDefault();
            if (isBuyPreset(presetDraft)) onConfig({ ...config, preset: presetDraft });
          }}
        >
          <Input
            label={`${COLUMN_TITLE[col]} quick buy amount`}
            hideLabel
            mono
            inputMode="decimal"
            prefix={<BoltIcon size={12} />}
            value={presetDraft}
            error={isBuyPreset(presetDraft) ? undefined : ' '}
            onChange={(e) => setPresetDraft(e.target.value.trim())}
            onBlur={() => {
              if (isBuyPreset(presetDraft)) {
                if (presetDraft !== config.preset) onConfig({ ...config, preset: presetDraft });
              } else setPresetDraft(config.preset);
            }}
          />
        </form>
        <Button
          size="sm"
          variant={filterCount ? 'primary' : 'ghost'}
          icon={<SlidersHorizontal size={14} strokeWidth={1.5} />}
          aria-label={`Filters of ${COLUMN_TITLE[col]}${filterCount ? `, ${filterCount} on` : ''}`}
          onClick={onOpenFilters}
        >
          {filterCount ? String(filterCount) : undefined}
        </Button>
      </header>
      {frozen && newCount > 0 && (
        <Button
          size="sm"
          variant="secondary"
          block
          onClick={() => {
            setFrozen(null);
            scroller.current?.scrollTo({ top: 0 });
          }}
        >
          {newCount} new
        </Button>
      )}
      <div
        ref={scroller}
        className="pulse-col__list"
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') setFrozen(visible.map((t) => t.ta as string));
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setFrozen(null);
        }}
      >
        {isLoading ? (
          <div className="grid gap-1 p-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} height={CARD_H - 8} />
            ))}
          </div>
        ) : error ? (
          <ErrorState compact message="Pulse did not load" onRetry={() => void refetch()} />
        ) : list.length === 0 ? (
          <EmptyState
            compact
            seed={col}
            hint={filterCount ? 'Nothing matches the filters.' : 'Waiting for the next token.'}
          />
        ) : (
          <div style={{ height: v.getTotalSize(), position: 'relative' }}>
            {v.getVirtualItems().map((row) => {
              const t = list[row.index];
              if (!t?.ta) return null;
              return (
                <div
                  key={row.key}
                  data-index={row.index}
                  ref={v.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    transform: `translateY(${row.start}px)`,
                  }}
                >
                  <PulseCard
                    token={t}
                    preset={config.preset}
                    boosted={boosted.has(t.ta)}
                    risk={risk}
                    isNew={fresh.has(t.ta)}
                    flash={flash.get(t.ta) ?? null}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
