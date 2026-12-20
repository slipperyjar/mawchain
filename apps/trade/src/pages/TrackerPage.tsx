/**
 * Wallet tracker (P13 §4): tracked wallets (address or .degen name, label, colour from the tracker
 * palette), their live trades (`trades:wallet:{addr}`) with a manual "Copy buy {preset}", and JSON
 * import/export. Synced through `/v1/me/tracked-wallets` with a session.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { Download, Trash2, Upload } from 'lucide-react';
import { DENOM } from '@degen/config';
import { useDegen, degenKeys } from '@degen/react';
import { fromEmojiAddress, looksLikeEmojiAddress, toEmojiAddress } from '@degen/sdk/core';
import { parseRecipient } from '@degen/sdk/names';
import type { TokenWithStats, TrackedWallet, Trade } from '@degen/types';
import {
  AddressLabel,
  Amount,
  Button,
  DataTable,
  EmojiAddress,
  EmptyState,
  IconButton,
  Input,
  TAG_COLORS,
  Textarea,
  TimeAgo,
  cleanText,
  cn,
  copyText,
  toast,
  type Column,
} from '@degen/ui';
import { Dialog } from '../components/Dialog';
import { QuickBuy } from '../components/QuickBuy';
import { useTrackedFeed } from '../data/tracked-feed';
import { errorLine } from '../lib/errors';
import { TRACKED_MAX, colorOfTag, exportJson, parseImport, tagOf } from '../lib/tracker';
import { useSettings } from '../state/settings';
import { useTracked } from '../state/tracked';
import { useTerminal } from '../terminal/context';

const TAG_BG = [
  'bg-tag-1',
  'bg-tag-2',
  'bg-tag-3',
  'bg-tag-4',
  'bg-tag-5',
  'bg-tag-6',
  'bg-tag-7',
  'bg-tag-8',
];
const TAG_TEXT = [
  'text-tag-1',
  'text-tag-2',
  'text-tag-3',
  'text-tag-4',
  'text-tag-5',
  'text-tag-6',
  'text-tag-7',
  'text-tag-8',
];

/** Under an emoji address the field shows the `maw1…` it stands for (02 §8.1). */
function resolvedHint(input: string): ReactNode {
  const raw = input.trim();
  if (!raw || !looksLikeEmojiAddress(raw)) return undefined;
  try {
    return (
      <span className="font-mono text-12 text-bone-dim">
        <span aria-hidden>→ </span>
        {fromEmojiAddress(raw)}
      </span>
    );
  } catch {
    return undefined;
  }
}

function AddForm() {
  const { names } = useDegen();
  const add = useTracked((s) => s.add);
  const count = useTracked((s) => s.wallets.length);
  const [who, setWho] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid items-end gap-2 md:grid-cols-[2fr_1fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        const input = who.trim();
        if (!input) return;
        setBusy(true);
        setError(null);
        void (async () => {
          try {
            const r = await parseRecipient(input, names);
            if (!add(r.address, label || (r.kind === 'name' ? input : '')))
              throw new Error(
                count >= TRACKED_MAX ? `Up to ${TRACKED_MAX} wallets` : 'Already tracked',
              );
            setWho('');
            setLabel('');
          } catch (err) {
            setError(errorLine(err));
          } finally {
            setBusy(false);
          }
        })();
      }}
    >
      <Input
        label="Wallet address, emoji address or name"
        mono
        value={who}
        error={error ?? undefined}
        hint={resolvedHint(who)}
        onChange={(e) => {
          setWho(e.target.value);
          setError(null);
        }}
      />
      <Input
        label="Label"
        maxLength={24}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Button type="submit" variant="primary" loading={busy}>
        Track
      </Button>
    </form>
  );
}

function ColorPicker({ w }: { w: TrackedWallet }) {
  const update = useTracked((s) => s.update);
  const tag = tagOf(w);
  return (
    <span
      className="inline-flex gap-1"
      role="radiogroup"
      aria-label={`Colour of ${w.label || w.address}`}
    >
      {TAG_COLORS.map((_, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={tag === i + 1}
          aria-label={`Colour ${i + 1}`}
          className={cn('swatch', TAG_BG[i])}
          onClick={() => update(w.address, { color: colorOfTag(i + 1) })}
        />
      ))}
    </span>
  );
}

function WalletList() {
  const wallets = useTracked((s) => s.wallets);
  const update = useTracked((s) => s.update);
  const remove = useTracked((s) => s.remove);
  if (wallets.length === 0)
    return (
      <EmptyState
        compact
        phrase="No wallets tracked yet."
        hint="Track a wallet to see its trades live and copy them by hand."
      />
    );
  return (
    <ul className="grid gap-1">
      {wallets.map((w) => (
        <li
          key={w.address}
          className="tile grid items-center gap-2 px-3 py-2 md:grid-cols-[minmax(0,1fr)_200px_auto_auto]"
        >
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <AddressLabel address={w.address} tag={tagOf(w)} copy />
            <EmojiAddress emoji={toEmojiAddress(w.address)} display="short" copy={false} />
          </span>
          <Input
            label="Label"
            hideLabel
            maxLength={24}
            defaultValue={w.label}
            onBlur={(e) => {
              if (e.target.value !== w.label) update(w.address, { label: e.target.value });
            }}
          />
          <ColorPicker w={w} />
          <IconButton
            label={`Stop tracking ${w.label || w.address}`}
            size="sm"
            onClick={() => remove(w.address)}
          >
            <Trash2 size={14} strokeWidth={1.5} />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

function ImportExport() {
  const wallets = useTracked((s) => s.wallets);
  const replace = useTracked((s) => s.replace);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [skipped, setSkipped] = useState<string[]>([]);
  return (
    <>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={<Upload size={14} strokeWidth={1.5} />}
          onClick={() => setOpen(true)}
        >
          Import JSON
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon={<Download size={14} strokeWidth={1.5} />}
          disabled={wallets.length === 0}
          onClick={() => {
            const json = exportJson(wallets);
            const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'tracked-wallets.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            void copyText(json);
            toast.success('Exported', { description: 'Downloaded and copied to the clipboard' });
          }}
        >
          Export JSON
        </Button>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Import tracked wallets" size="md">
        <div className="grid gap-gap">
          <Textarea
            label="JSON"
            hint='An export of this page, or a list like [{"address":"…","label":"…"}]'
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {skipped.length > 0 && (
            <ul className="text-12 text-wait">
              {skipped.slice(0, 10).map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
          <Button
            variant="primary"
            disabled={!text.trim()}
            onClick={() => {
              const r = parseImport(text, wallets);
              setSkipped(r.skipped);
              if (r.wallets.length) {
                replace([...wallets, ...r.wallets]);
                toast.success(
                  `Imported ${r.wallets.length} wallet${r.wallets.length === 1 ? '' : 's'}`,
                );
                if (r.skipped.length === 0) {
                  setText('');
                  setOpen(false);
                }
              } else if (r.skipped.length === 0) toast.info('Nothing new to import');
            }}
          >
            Import
          </Button>
        </div>
      </Dialog>
    </>
  );
}

const combine = (rs: Array<UseQueryResult<TokenWithStats>>) => rs.map((r) => r.data ?? null);

function useTokenMeta(tas: readonly string[]): Map<string, TokenWithStats> {
  const { api } = useTerminal();
  const list = useQueries({
    queries: tas.map((ta) => ({
      queryKey: degenKeys.token(ta),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.token(ta, signal),
      staleTime: 60_000,
    })),
    combine,
  });
  return useMemo(() => {
    const m = new Map<string, TokenWithStats>();
    for (const t of list) if (t?.ta) m.set(t.ta, t);
    return m;
  }, [list]);
}

function Feed() {
  const trades = useTrackedFeed((s) => s.trades);
  const unfollowed = useTrackedFeed((s) => s.unfollowed);
  const byAddress = useTracked((s) => s.byAddress)();
  const presets = useSettings((s) => s.terminal.presets.buy);
  const idx = useSettings((s) => s.prefs.presetIdx);
  const preset = presets[idx] ?? presets[0] ?? '10';
  const tas = useMemo(() => [...new Set(trades.map((t) => t.ta))].slice(0, 100), [trades]);
  const meta = useTokenMeta(tas);
  const columns = useMemo<Array<Column<Trade>>>(
    () => [
      { id: 'age', header: 'Age', width: '64px', cell: (t) => <TimeAgo ts={t.ts} /> },
      {
        id: 'who',
        header: 'Wallet',
        width: 'minmax(120px, 1.2fr)',
        cell: (t) => {
          const w = byAddress.get(t.trader);
          const tag = w ? tagOf(w) : 1;
          return (
            <span className={cn('truncate font-ui', TAG_TEXT[tag - 1])}>
              {w?.label || `${t.trader.slice(0, 12)}…`}
            </span>
          );
        },
      },
      {
        id: 'side',
        header: 'Side',
        width: '56px',
        cell: (t) => (
          <span className={cn('dg-mono', t.side === 'buy' ? 'text-up' : 'text-down')}>
            {t.side === 'buy' ? 'BUY' : 'SELL'}
          </span>
        ),
      },
      {
        id: 'token',
        header: 'Token',
        cell: (t) => (
          <Link to="/t/$ta" params={{ ta: t.ta }} className="text-bone hover:underline">
            {meta.get(t.ta)
              ? `$${cleanText(meta.get(t.ta)?.symbol ?? '', 12)}`
              : `${t.ta.slice(0, 12)}…`}
          </Link>
        ),
      },
      {
        id: 'quote',
        header: DENOM.display,
        align: 'right',
        cell: (t) => <Amount value={t.quoteAmount} decimals={DENOM.exponent} symbol={null} />,
      },
      {
        id: 'copy',
        header: '',
        align: 'right',
        width: '124px',
        cell: (t) => {
          const m = meta.get(t.ta);
          if (t.side !== 'buy' || !m) return null;
          return (
            <QuickBuy
              token={{ ta: t.ta, symbol: cleanText(m.symbol, 12), decimals: m.decimals }}
              preset={preset}
              source="tracker"
              text={`Copy ${preset}`}
            />
          );
        },
      },
    ],
    [byAddress, meta, preset],
  );
  return (
    <section className="grid gap-2" aria-label="Live feed">
      <h2 className="panel-title">Live feed</h2>
      {unfollowed > 0 && (
        <p className="text-12 text-wait">
          {unfollowed} wallets are not followed live: the connection is at its channel limit.
        </p>
      )}
      <DataTable
        label="Tracked trades"
        columns={columns}
        rows={trades}
        rowKey={(t) => t.id}
        rowTone={(t) => (t.side === 'buy' ? 'up' : 'down')}
        empty={<EmptyState compact hint="Trades of tracked wallets show up here live." />}
        height={520}
      />
    </section>
  );
}

export default function TrackerPage() {
  const count = useTracked((s) => s.wallets.length);
  return (
    <div className="page grid gap-gap lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <section className="grid content-start gap-gap" aria-label="Tracked wallets">
        <div className="flex items-center gap-2">
          <h2 className="panel-title">
            Tracked wallets{' '}
            <span className="font-mono text-13 font-normal text-bone-dim">
              {count}/{TRACKED_MAX}
            </span>
          </h2>
          <span className="ml-auto">
            <ImportExport />
          </span>
        </div>
        <AddForm />
        <WalletList />
      </section>
      <Feed />
    </div>
  );
}
