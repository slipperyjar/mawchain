/**
 * Terminal settings (P13 §3–§5): buy/sell presets, slippage per venue, hotkeys, sound, risk
 * thresholds, alerts and the price/mcap levels set on token pages. The synced part follows the
 * ADR-036 session of the main wallet; the rest stays in this browser.
 */
import { DENOM } from '@degen/config';
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useSession } from '@degen/react';
import type { RiskThresholds } from '@degen/ui';
import {
  AddressLabel,
  Button,
  IconButton,
  Input,
  SegmentedControl,
  Switch,
  formatBps,
  parseAmountInput,
  toast,
  type Theme,
} from '@degen/ui';
import { Dialog } from '../components/Dialog';
import { BUY_PRESET_COUNT, MAX_SLIPPAGE_BPS, isBuyPreset, isSellPreset } from '../lib/presets';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';

const RISK_ROWS: Array<{ key: keyof RiskThresholds; label: string }> = [
  { key: 'creatorPct', label: 'Creator holds %' },
  { key: 'top10Pct', label: 'Top 10 %' },
  { key: 'snipersPct', label: 'Snipers %' },
  { key: 'insidersPct', label: 'Insiders %' },
  { key: 'bundlePct', label: 'Bundled %' },
];

const pctToBpsInput = (v: string): number | null => {
  const b = parseAmountInput(v.trim(), 2);
  return b === null || b < 0n || b > BigInt(MAX_SLIPPAGE_BPS) ? null : Number(b);
};
const bpsToPct = (bps: number) => formatBps(bps, 2).replace('%', '').trim();
const pctNumber = (v: string): number | null => {
  if (!/^\d{1,3}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n <= 100 ? n : null;
};

function PresetsSection() {
  const terminal = useSettings((s) => s.terminal);
  const setTerminal = useSettings((s) => s.setTerminal);
  const [buy, setBuy] = useState(terminal.presets.buy);
  const [sell, setSell] = useState(terminal.presets.sell.join(', '));
  const [curve, setCurve] = useState(bpsToPct(terminal.slippageBps));
  const [pool, setPool] = useState(bpsToPct(terminal.slippagePoolBps));
  useEffect(() => {
    setBuy(terminal.presets.buy);
    setSell(terminal.presets.sell.join(', '));
    setCurve(bpsToPct(terminal.slippageBps));
    setPool(bpsToPct(terminal.slippagePoolBps));
  }, [terminal]);

  const sellList = sell.split(/[,\s]+/).filter(Boolean);
  const buyOk = buy.length === BUY_PRESET_COUNT && buy.every(isBuyPreset);
  const sellOk = sellList.length > 0 && sellList.length <= 4 && sellList.every(isSellPreset);
  const curveBps = pctToBpsInput(curve);
  const poolBps = pctToBpsInput(pool);
  const ok = buyOk && sellOk && curveBps !== null && poolBps !== null;

  return (
    <section className="grid gap-gap" aria-labelledby="set-presets">
      <h3 id="set-presets" className="panel-title">
        Presets and slippage
      </h3>
      <div className="grid grid-cols-4 gap-2">
        {buy.map((v, i) => (
          <Input
            key={i}
            label={`Buy ${i + 1}`}
            mono
            inputMode="decimal"
            suffix={DENOM.display}
            value={v}
            error={isBuyPreset(v) ? undefined : 'Invalid'}
            onChange={(e) => setBuy(buy.map((x, j) => (j === i ? e.target.value.trim() : x)))}
          />
        ))}
      </div>
      <Input
        label="Sell presets, % of the balance"
        hint="Up to 4, e.g. 25, 50, 100"
        mono
        value={sell}
        error={sellOk ? undefined : 'Use 1–4 percents between 0.01 and 100'}
        onChange={(e) => setSell(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-2">
        <Input
          label="Slippage on the curve"
          mono
          inputMode="decimal"
          suffix="%"
          value={curve}
          error={curveBps === null ? 'Between 0 and 50 %' : undefined}
          onChange={(e) => setCurve(e.target.value)}
        />
        <Input
          label="Slippage in pools"
          mono
          inputMode="decimal"
          suffix="%"
          value={pool}
          error={poolBps === null ? 'Between 0 and 50 %' : undefined}
          onChange={(e) => setPool(e.target.value)}
        />
      </div>
      <Button
        variant="primary"
        size="sm"
        disabled={!ok}
        onClick={() => {
          if (!ok || curveBps === null || poolBps === null) return;
          setTerminal({
            presets: { buy, sell: sellList },
            slippageBps: curveBps,
            slippagePoolBps: poolBps,
          });
          toast.success('Presets saved');
        }}
      >
        Save presets
      </Button>
    </section>
  );
}

function RiskSection() {
  const risk = useSettings((s) => s.prefs.risk);
  const setPrefs = useSettings((s) => s.setPrefs);
  const [draft, setDraft] = useState(
    () =>
      Object.fromEntries(RISK_ROWS.map((r) => [r.key, risk[r.key].map(String)])) as Record<
        keyof RiskThresholds,
        string[]
      >,
  );
  const parsed = RISK_ROWS.map((r) => {
    const [w = '', d = ''] = draft[r.key];
    const a = pctNumber(w);
    const b = pctNumber(d);
    return {
      key: r.key,
      pair: a !== null && b !== null && a <= b ? ([a, b] as [number, number]) : null,
    };
  });
  const ok = parsed.every((p) => p.pair);
  return (
    <section className="grid gap-gap" aria-labelledby="set-risk">
      <h3 id="set-risk" className="panel-title">
        Risk line: warn / danger
      </h3>
      {RISK_ROWS.map((r) => (
        <div key={r.key} className="grid grid-cols-[1fr_80px_80px] items-end gap-2">
          <span className="text-13 text-bone-dim">{r.label}</span>
          {[0, 1].map((i) => (
            <Input
              key={i}
              label={i === 0 ? 'Warn' : 'Danger'}
              hideLabel
              mono
              inputMode="numeric"
              value={draft[r.key][i] ?? ''}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  [r.key]: draft[r.key].map((x, j) => (j === i ? e.target.value : x)),
                })
              }
            />
          ))}
        </div>
      ))}
      <Button
        size="sm"
        variant="secondary"
        disabled={!ok}
        onClick={() => {
          const next = { ...risk };
          for (const p of parsed) if (p.pair) next[p.key] = p.pair;
          setPrefs({ risk: next });
          toast.success('Thresholds saved');
        }}
      >
        Save thresholds
      </Button>
    </section>
  );
}

function AlertsSection() {
  const alerts = useSettings((s) => s.prefs.alerts);
  const levels = useSettings((s) => s.prefs.levels);
  const setPrefs = useSettings((s) => s.setPrefs);
  const removeLevel = useSettings((s) => s.removeLevel);
  const [minQuote, setMinQuote] = useState(alerts.trackedMinQuote);
  const [pct, setPct] = useState(alerts.positionPct === null ? '' : String(alerts.positionPct));
  const set = (patch: Partial<typeof alerts>) => setPrefs({ alerts: { ...alerts, ...patch } });
  const permission = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  return (
    <section className="grid gap-gap" aria-labelledby="set-alerts">
      <h3 id="set-alerts" className="panel-title">
        Alerts
      </h3>
      <Switch
        checked={alerts.migration}
        onChange={(v) => set({ migration: v })}
        label="Watchlist token migrates to a pool"
      />
      <Switch
        checked={alerts.trackedBuys}
        onChange={(v) => set({ trackedBuys: v })}
        label="Tracked wallet buys"
      />
      <Input
        label="Smallest tracked buy that alerts"
        mono
        inputMode="decimal"
        suffix={DENOM.display}
        value={minQuote}
        onChange={(e) => setMinQuote(e.target.value)}
        onBlur={() => {
          const ok = /^\d{1,30}(\.\d{1,18})?$/.test(minQuote.trim());
          if (ok) set({ trackedMinQuote: minQuote.trim() });
          else setMinQuote(alerts.trackedMinQuote);
        }}
      />
      <Input
        label="Position moves ± %"
        hint="Empty turns it off"
        mono
        inputMode="numeric"
        suffix="%"
        value={pct}
        onChange={(e) => setPct(e.target.value)}
        onBlur={() => {
          const v = pct.trim();
          if (v === '') return set({ positionPct: null });
          const n = /^\d{1,4}$/.test(v) ? Number(v) : NaN;
          if (n >= 1 && n <= 1000) set({ positionPct: n });
          else setPct(alerts.positionPct === null ? '' : String(alerts.positionPct));
        }}
      />
      <Switch
        checked={alerts.notify && permission === 'granted'}
        disabled={permission === 'unsupported' || permission === 'denied'}
        onChange={(v) => {
          if (!v) return set({ notify: false });
          void Notification.requestPermission().then((p) => set({ notify: p === 'granted' }));
        }}
        label={
          permission === 'denied'
            ? 'Browser notifications (blocked in the browser settings)'
            : permission === 'unsupported'
              ? 'Browser notifications (not supported here)'
              : 'Browser notifications'
        }
      />
      {levels.length > 0 && (
        <ul className="grid gap-1">
          {levels.map((l) => (
            <li key={l.id} className="flex items-center gap-2 text-13">
              <span className="flex-1 text-bone">
                ${l.symbol} {l.metric} {l.direction} <span className="font-mono">{l.level}</span>{' '}
                {DENOM.display}
                {l.firedAt && <span className="mark ml-2">fired</span>}
              </span>
              <IconButton
                label={`Remove the ${l.symbol} alert`}
                size="sm"
                onClick={() => removeLevel(l.id)}
              >
                <Trash2 size={14} strokeWidth={1.5} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const THEMES: Array<{ value: Theme; label: string }> = [
  { value: 'ink', label: 'Ink' },
  { value: 'glass', label: 'Glass' },
];

function GeneralSection() {
  const terminal = useSettings((s) => s.terminal);
  const setTerminal = useSettings((s) => s.setTerminal);
  const theme = useSettings((s) => s.prefs.theme);
  const setPrefs = useSettings((s) => s.setPrefs);
  const syncedFor = useSettings((s) => s.syncedFor);
  const set = useUi((s) => s.set);
  const { session } = useSession();
  return (
    <section className="grid gap-gap" aria-labelledby="set-general">
      <h3 id="set-general" className="panel-title">
        General
      </h3>
      <div className="flex items-center gap-gap">
        <Switch
          checked={terminal.hotkeys}
          onChange={(v) => setTerminal({ hotkeys: v })}
          label="Hotkeys"
        />
        <Button
          size="sm"
          variant="ghost"
          onClick={() => set({ settings: false, cheatSheet: true })}
        >
          Show keys
        </Button>
      </div>
      <Switch
        checked={terminal.sound}
        onChange={(v) => setTerminal({ sound: v })}
        label="Execution sound"
      />
      <div className="flex flex-wrap items-center justify-between gap-gap">
        <span className="text-14 text-bone">
          Theme
          <span className="block text-12 text-bone-dim">
            Ink is dark for long sessions, glass is the light MAW look.
          </span>
        </span>
        <SegmentedControl
          label="Theme"
          size="sm"
          options={THEMES}
          value={theme}
          onChange={(v) => setPrefs({ theme: v })}
        />
      </div>
      <p className="text-13 text-bone-dim">
        {syncedFor && session ? (
          <>
            Presets, slippage, Pulse filters and tracked wallets sync to{' '}
            <AddressLabel address={syncedFor} />.
          </>
        ) : (
          'Settings stay in this browser. Sign in with your main wallet to sync them across devices.'
        )}
      </p>
    </section>
  );
}

export function SettingsDialog() {
  const open = useUi((s) => s.settings);
  const set = useUi((s) => s.set);
  return (
    <Dialog
      open={open}
      onClose={() => set({ settings: false })}
      eyebrow="Settings"
      title="Terminal settings"
      size="md"
    >
      <div className="grid gap-gap-lg">
        <GeneralSection />
        <PresetsSection />
        <RiskSection />
        <AlertsSection />
      </div>
    </Dialog>
  );
}
