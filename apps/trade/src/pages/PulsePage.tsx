/**
 * Pulse (P13 §2), the terminal's home: New Pairs, Final Stretch and Migrated as live columns on
 * desktop; three swipeable tabs on mobile. Per-column filters and quick-buy presets are part of the
 * synced terminal settings.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PulseColumn } from '@degen/types';
import { Tabs, useIsMobile } from '@degen/ui';
import { HotWalletNote } from '../components/HotWalletNote';
import { PulseColumnView } from '../components/PulseColumnView';
import { PulseFilterSheet } from '../components/PulseFilterSheet';
import {
  COLUMN_TITLE,
  PULSE_COLUMNS,
  columnsFromSettings,
  columnsToSettings,
  type ColumnConfig,
} from '../lib/pulse-filters';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useTerminal, useTrading } from '../terminal/context';

const SWIPE_PX = 60;
/** `GET /boosts` answers at most 50 tokens (02 §3); a larger limit is refused with 400. */
const BOOSTS_MAX = 50;

function useBoosted(): ReadonlySet<string> {
  const { api } = useTerminal();
  const { data } = useQuery({
    queryKey: ['trade', 'boosts'],
    queryFn: ({ signal }) => api.boosts(BOOSTS_MAX, signal),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return useMemo(
    () => new Set((data ?? []).flatMap((b) => (b.token.ta ? [b.token.ta] : []))),
    [data],
  );
}

export default function PulsePage() {
  const pulseFilters = useSettings((s) => s.terminal.pulseFilters);
  const setTerminal = useSettings((s) => s.setTerminal);
  const risk = useSettings((s) => s.prefs.risk);
  const filtersCol = useUi((s) => s.filters);
  const setUi = useUi((s) => s.set);
  const trading = useTrading();
  const mobile = useIsMobile();
  const boosted = useBoosted();
  const [tab, setTab] = useState<PulseColumn>('new');
  const [counts, setCounts] = useState<Record<PulseColumn, number>>({
    new: 0,
    stretch: 0,
    migrated: 0,
  });
  const touch = useRef<{ x: number; y: number } | null>(null);

  const cols = useMemo(() => columnsFromSettings(pulseFilters), [pulseFilters]);
  const save = useCallback(
    (col: PulseColumn, c: ColumnConfig) =>
      setTerminal({ pulseFilters: columnsToSettings({ ...cols, [col]: c }) }),
    [cols, setTerminal],
  );
  const countSetters = useMemo(
    () =>
      Object.fromEntries(
        PULSE_COLUMNS.map((c) => [
          c,
          (n: number) => setCounts((p) => (p[c] === n ? p : { ...p, [c]: n })),
        ]),
      ) as Record<PulseColumn, (n: number) => void>,
    [],
  );

  const column = (col: PulseColumn) => (
    <PulseColumnView
      key={col}
      col={col}
      config={cols[col]}
      boosted={boosted}
      risk={risk}
      onConfig={(c) => save(col, c)}
      onOpenFilters={() => setUi({ filters: col })}
      compactHeader={mobile}
      onCount={countSetters[col]}
    />
  );

  return (
    <div className="page grid gap-gap">
      {trading.status === 'empty' && <HotWalletNote />}
      {mobile ? (
        <>
          <Tabs
            label="Pulse columns"
            fill
            value={tab}
            onChange={setTab}
            items={PULSE_COLUMNS.map((c) => ({
              id: c,
              label: COLUMN_TITLE[c],
              badge: counts[c] || undefined,
            }))}
          />
          <div
            className="pulse-grid"
            onTouchStart={(e) => {
              const t = e.touches[0];
              touch.current = t ? { x: t.clientX, y: t.clientY } : null;
            }}
            onTouchEnd={(e) => {
              const start = touch.current;
              const t = e.changedTouches[0];
              touch.current = null;
              if (!start || !t) return;
              const dx = t.clientX - start.x;
              const dy = t.clientY - start.y;
              if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
              const i = PULSE_COLUMNS.indexOf(tab);
              const next = PULSE_COLUMNS[dx < 0 ? Math.min(i + 1, 2) : Math.max(i - 1, 0)];
              if (next) setTab(next);
            }}
          >
            {column(tab)}
          </div>
        </>
      ) : (
        <div className="pulse-grid">{PULSE_COLUMNS.map(column)}</div>
      )}
      <PulseFilterSheet
        col={filtersCol}
        value={filtersCol ? cols[filtersCol].filters : {}}
        onApply={(f) => filtersCol && save(filtersCol, { ...cols[filtersCol], filters: f })}
        onClose={() => setUi({ filters: null })}
      />
    </div>
  );
}
