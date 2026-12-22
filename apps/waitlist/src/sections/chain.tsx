/**
 * Sections of the /chain/ page. Drawings are diagrams, not data: nothing here imitates a
 * live feed (03 §10). The Token Address grinder is real: it runs the SDK's `grindSalt` in the
 * visitor's browser, exactly as the launchpad will.
 */
import { toBech32 } from '@degen/sdk/address';
import { toEmojiAddress } from '@degen/sdk/core';
import { grindSalt } from '@degen/sdk/ta';
import {
  Button,
  CopyButton,
  EmojiAddress,
  Eyebrow,
  LiveDot,
  MonoValue,
  cn,
  formatCount,
  useMediaQuery,
} from '@degen/ui';
import {
  ArrowLeftRight,
  ArrowUpDown,
  AtSign,
  Box,
  Check,
  Image as ImageIcon,
  Layers,
  Pickaxe,
  Rocket,
  RotateCcw,
  Send,
  TrendingDown,
  TrendingUp,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { COIN_STAGES, CURVE, MODULES, PREFIX, SPEC_SHEET, TA_SUFFIX } from '../content/chain.ts';
import { PRODUCTS } from '../content/products.ts';
import { useScrollProgress } from '../lib/reveal.ts';
import { SectionHead } from './common.tsx';

// ---------------------------------------------------------------------------------------------
// Block conveyor: waiting transactions drop into the open block one by one; a second later the
// block crosses the commit line, closes and is final. Kinds of transactions only, no amounts or
// heights: it is a drawing of how blocks work, not a feed.

const TX_KINDS: Array<{ label: string; Icon: LucideIcon }> = [
  { label: 'Swap', Icon: ArrowLeftRight },
  { label: 'Launch', Icon: Rocket },
  { label: 'Send', Icon: Send },
  { label: 'Buy', Icon: TrendingUp },
  { label: 'Name', Icon: AtSign },
  { label: 'Mint', Icon: ImageIcon },
  { label: 'Sell', Icon: TrendingDown },
  { label: 'Stake', Icon: Layers },
  { label: 'Bridge', Icon: Waypoints },
];
const TX_PER_BLOCK = 4;
/** closed blocks kept to the left of the commit line: enough for the widest page */
const CLOSED_BLOCKS = 8;
const BLOCK_MS = 1000;

/** The transactions of block `n`: always the same for a block, always four different kinds. */
export function blockTxs(n: number): typeof TX_KINDS {
  return Array.from(
    { length: TX_PER_BLOCK },
    (_, i) => TX_KINDS[(n * TX_PER_BLOCK + i) % TX_KINDS.length] as (typeof TX_KINDS)[number],
  );
}

export function BlockConveyor() {
  const ref = useRef<HTMLDivElement>(null);
  // the open block; it starts high enough that the closed ones before it have numbers too
  const [open, setOpen] = useState(CLOSED_BLOCKS);

  // one block a second while the drawing is on screen; a still picture under reduced motion
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let timer = 0;
    let seen = false;
    const sync = () => {
      window.clearInterval(timer);
      timer = 0;
      if (seen && !document.hidden) {
        timer = window.setInterval(() => setOpen((n) => n + 1), BLOCK_MS);
      }
    };
    const io = new IntersectionObserver((entries) => {
      seen = entries.some((e) => e.isIntersecting);
      sync();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(timer);
      io.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  const blocks = Array.from({ length: CLOSED_BLOCKS + 1 }, (_, i) => open - CLOSED_BLOCKS + i);
  return (
    <div
      ref={ref}
      className="wl-conveyor"
      role="img"
      aria-label="Transactions drop into the open block. Every second the block commits and is final."
    >
      <div className="wl-conveyor__pool" aria-hidden>
        {[open, open + 1].flatMap((n) =>
          blockTxs(n).map(({ label, Icon }, i) => (
            <span
              key={`${n}-${i}`}
              className={cn('wl-tx wl-tx--loose', n === open && 'wl-tx--go')}
              style={{ '--i': i, '--x': (n * 5 + i * 3) % 4 } as CSSProperties}
            >
              <Icon size={12} strokeWidth={2} />
              {label}
            </span>
          )),
        )}
      </div>
      {/* one moving belt, so the blocks can never drift apart */}
      <div className="wl-belt" style={{ '--open': open } as CSSProperties} aria-hidden>
        {blocks.map((n) => {
          const closed = n < open;
          return (
            <div
              key={n}
              className={cn('wl-block', closed ? 'wl-block--final' : 'wl-block--open')}
              style={{ '--n': n } as CSSProperties}
            >
              <span className="wl-block__head">
                <Box size={12} strokeWidth={2} />
                Block
              </span>
              {blockTxs(n).map(({ label, Icon }, i) => (
                <span key={i} className="wl-tx" style={{ '--i': i } as CSSProperties}>
                  <Icon size={12} strokeWidth={2} />
                  {label}
                </span>
              ))}
              <span className="wl-block__foot">
                {closed ? (
                  <>
                    <Check size={12} strokeWidth={3} />
                    Final
                  </>
                ) : (
                  <span className="wl-block__bar" />
                )}
              </span>
            </div>
          );
        })}
      </div>
      <span className="wl-conveyor__line" aria-hidden>
        <span className="dg-mark">Commit</span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Address anatomy

/** A fixed, valid example address (20 bytes 0x00…0x13), so the page shows real bech32. */
export const EXAMPLE = toBech32(Uint8Array.from({ length: 20 }, (_, i) => (i * 37 + 11) & 0xff));

export function splitAddress(addr: string): {
  hrp: string;
  sep: string;
  data: string;
  check: string;
} {
  const at = addr.lastIndexOf('1');
  return {
    hrp: addr.slice(0, at),
    sep: '1',
    data: addr.slice(at + 1, -6),
    check: addr.slice(-6),
  };
}

/**
 * One account in its two spellings, text and emoji, as two equal plates that trade places: once on
 * their own when they come into view, then with the button between them. No copy buttons: nobody
 * holds the key of the example account. `legend` adds what each part of the text form means.
 */
export function AddressAnatomy({ legend = false }: { legend?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [swapped, setSwapped] = useState(false);
  const touched = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let timer = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        timer = window.setTimeout(() => {
          if (!touched.current) setSwapped(true);
        }, 1100);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(timer);
      io.disconnect();
    };
  }, []);

  const a = splitAddress(EXAMPLE);
  const parts = [
    {
      cls: 'hrp',
      text: a.hrp,
      label: 'Prefix',
      note: 'Names the network, so it never gets mixed up.',
    },
    { cls: 'sep', text: a.sep, label: 'Separator', note: 'Always 1.' },
    {
      cls: 'data',
      text: a.data,
      label: 'Account',
      note: 'Your account, derived from your own key.',
    },
    { cls: 'check', text: a.check, label: 'Checksum', note: 'One typo and the wallet refuses it.' },
  ];
  return (
    <figure ref={ref} className="wl-anatomy" data-reveal>
      <div className={cn('wl-twin', swapped && 'wl-twin--swapped')}>
        <div className="wl-twin__plate wl-twin__plate--text">
          <span className="dg-mark">As text</span>
          <p className="wl-anatomy__addr dg-mono" aria-label={`Example address ${EXAMPLE}`}>
            {parts.map((p) => (
              <span key={p.cls} className={`wl-anatomy__part wl-anatomy__part--${p.cls}`}>
                {p.text}
              </span>
            ))}
          </p>
        </div>
        <div className="wl-twin__mid">
          <button
            type="button"
            className="wl-twin__swap"
            aria-label="Swap the text and emoji address"
            aria-pressed={swapped}
            onClick={() => {
              touched.current = true;
              setSwapped((v) => !v);
            }}
          >
            <ArrowUpDown size={18} strokeWidth={2} aria-hidden />
          </button>
          <span className="wl-twin__same">Same account</span>
        </div>
        <div className="wl-twin__plate wl-twin__plate--emoji">
          <span className="dg-mark">As emoji</span>
          <EmojiAddress emoji={toEmojiAddress(EXAMPLE)} display="grid" copy={false} />
        </div>
      </div>
      <figcaption>
        <p className="wl-twin__note">
          Share or paste either one. The wallet reads both as the same account.
        </p>
        {legend && (
          <ol className="wl-anatomy__legend">
            {parts.map((p, i) => (
              <li
                key={p.cls}
                className={`wl-anatomy__key wl-anatomy__key--${p.cls}`}
                data-reveal
                style={{ '--d': `${120 + i * 80}ms` } as CSSProperties}
              >
                <span className="dg-mark">{p.label}</span>
                <span>{p.note}</span>
              </li>
            ))}
          </ol>
        )}
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------------------------------------
// Token Address grinder

type GrindState =
  | { kind: 'idle' }
  | { kind: 'running'; tries: number }
  | { kind: 'done'; tries: number; ta: string; ms: number }
  | { kind: 'error'; message: string };

export function TaGrinder() {
  const suffix = TA_SUFFIX;
  const [state, setState] = useState<GrindState>({ kind: 'idle' });
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  if (!suffix) return null;

  const run = async () => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setState({ kind: 'running', tries: 0 });
    const creator = crypto.getRandomValues(new Uint8Array(20));
    const t0 = performance.now();
    try {
      const r = await grindSalt(creator, suffix, {
        signal: c.signal,
        chunk: 2048,
        onProgress: (tries) => setState({ kind: 'running', tries }),
      });
      setState({ kind: 'done', tries: r.tries, ta: r.ta, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      if (c.signal.aborted) return;
      setState({ kind: 'error', message: e instanceof Error ? e.message : 'Grind failed' });
    }
  };

  const ta = state.kind === 'done' ? state.ta : null;
  const tries = state.kind === 'running' || state.kind === 'done' ? state.tries : 0;
  return (
    <div
      className={cn('dg-card wl-grinder', state.kind === 'running' && 'wl-grinder--hot')}
      data-reveal
    >
      <div className="wl-grinder__head">
        <span className="dg-eyebrow">
          {state.kind === 'running' && <LiveDot status="live" size="sm" />}
          <span>
            {state.kind === 'running'
              ? 'Searching'
              : state.kind === 'done'
                ? 'Found'
                : 'Address search'}
          </span>
        </span>
        <span className="dg-mark">runs in your browser</span>
      </div>
      <p className="wl-grinder__ta dg-mono" aria-live="polite">
        {ta ? (
          <>
            <span className="wl-grinder__body">{ta.slice(0, -suffix.length)}</span>
            <span className="wl-grinder__suffix">{ta.slice(-suffix.length)}</span>
          </>
        ) : (
          <span className="wl-grinder__placeholder">
            {PREFIX}
            {'·'.repeat(12)}
            <span className="wl-nowrap">…{suffix}</span>
          </span>
        )}
      </p>
      <div className="wl-grinder__foot">
        <span className="wl-grinder__stat">
          <span className="dg-mark">Tries</span>
          <MonoValue>{formatCount(tries)}</MonoValue>
        </span>
        {state.kind === 'done' && (
          <span className="wl-grinder__stat">
            <span className="dg-mark">Time</span>
            <MonoValue>{formatCount(state.ms)} ms</MonoValue>
          </span>
        )}
        <span className="wl-grinder__actions">
          {ta && <CopyButton value={ta} label="Copy Token Address" size="md" />}
          <Button
            size="sm"
            variant={state.kind === 'idle' ? 'primary' : 'secondary'}
            loading={state.kind === 'running'}
            icon={
              state.kind === 'done' ? (
                <RotateCcw size={14} strokeWidth={1.75} aria-hidden />
              ) : (
                <Pickaxe size={14} strokeWidth={1.75} aria-hidden />
              )
            }
            onClick={() => void run()}
          >
            {state.kind === 'done' ? 'Grind again' : 'Grind a TA'}
          </Button>
        </span>
      </div>
      {state.kind === 'error' && (
        <p className="wl-note wl-note--wait" role="alert">
          {state.message}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Modules

export function ModuleList() {
  return (
    <ol className="wl-modules">
      {MODULES.map((m, i) => (
        <li
          key={m.id}
          className="wl-module"
          data-reveal
          style={{ '--d': `${(i % 3) * 70}ms` } as CSSProperties}
        >
          <span className="wl-module__no dg-mono" aria-hidden>
            {String(i + 1).padStart(2, '0')}
          </span>
          <span className="wl-module__code dg-mono">{m.code}</span>
          <h3 className="wl-module__title">{m.title}</h3>
          <p className="wl-module__text">{m.text}</p>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------------------------
// Life of a coin: the bonding curve draws itself as the section scrolls by.

const W = 600;
const H = 340;

/**
 * Price along the default curve (01 §8): constant product of virtual reserves, so price ∝
 * 1 / (virtual tokens left)². Geometry for the drawing only, normalized to the box.
 */
export function curvePath(steps = 48): string {
  const sold = (k: number) => (CURVE.realToken * k) / steps;
  const price = (s: number) => 1 / (CURVE.virtualToken - s) ** 2;
  const p0 = price(0);
  const p1 = price(CURVE.realToken);
  const pts: string[] = [];
  for (let k = 0; k <= steps; k++) {
    const x = 24 + ((W - 48) * k) / steps;
    const y = H - 24 - ((H - 64) * (price(sold(k)) - p0)) / (p1 - p0);
    pts.push(`${k === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

const PATH = curvePath();

export function CoinLife() {
  const ref = useRef<HTMLElement | null>(null);
  const figure = useRef<HTMLDivElement | null>(null);
  // desktop: the figure is sticky, so the whole section drives the drawing; mobile: the figure
  // scrolls away, so it draws by its own progress through the viewport
  const mobile = useMediaQuery('(max-width: 959px)');
  useScrollProgress(ref);
  useScrollProgress(figure, mobile);
  return (
    <section ref={ref} className="wl-life" aria-labelledby="life-title">
      <div ref={figure} className="wl-life__figure">
        <div className="wl-life__sticky">
          <Eyebrow>Bonding curve</Eyebrow>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="wl-life__svg"
            role="img"
            aria-label="Price rises along the bonding curve until the coin graduates into a pool"
          >
            <g className="wl-life__grid">
              {[1, 2, 3, 4].map((i) => (
                <line key={i} x1="24" x2={W - 24} y1={(H * i) / 5} y2={(H * i) / 5} />
              ))}
            </g>
            <path d={PATH} className="wl-life__ghost" />
            <path d={PATH} className="wl-life__curve" pathLength={1} />
            <g className="wl-life__grad">
              <line x1={W - 24} x2={W - 24} y1="16" y2={H - 24} />
              <text x={W - 32} y="30" textAnchor="end">
                GRADUATION
              </text>
            </g>
            <text x="24" y={H - 6} className="wl-life__axis">
              SUPPLY SOLD →
            </text>
          </svg>
          <p className="wl-life__caption dg-mark">
            Price rises as the curve sells. At the end the chain opens a pool and burns the LP.
          </p>
        </div>
      </div>
      <div className="wl-life__steps">
        <SectionHead
          index="04"
          mark="Life of a coin"
          id="life-title"
          title="From launch to open market"
          sub="One coin, four stages, no migration step. Numbers are starting values that governance can tune."
        />
        <ol className="wl-stages">
          {COIN_STAGES.map((s) => (
            <li key={s.id} className="wl-stage" data-reveal>
              <span className="dg-mark wl-stage__code">{s.code}</span>
              <h3 className="wl-stage__title">{s.title}</h3>
              <p className="wl-stage__text">{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Architecture: one config, one SDK, one indexer, one design.

const STACK = [
  { code: 'L1', title: 'Chain', text: 'Cosmos SDK app with native Go modules. No VM.' },
  { code: 'IDX', title: 'Indexer', text: 'Reads every block into Postgres within two blocks.' },
  {
    code: 'API',
    title: 'API and streams',
    text: 'REST and WebSocket: candles, trades, holders, status.',
  },
  { code: 'SDK', title: 'SDK', text: 'One TypeScript SDK for every app and for builders.' },
  {
    code: 'APPS',
    title: 'Apps',
    text: `${PRODUCTS.length} apps on one design system and one config file.`,
  },
];

export function StackDiagram() {
  return (
    <ol className="wl-stack" aria-label="How the pieces connect">
      {STACK.map((s, i) => (
        <li
          key={s.code}
          className="wl-stack__item"
          data-reveal
          style={{ '--d': `${i * 90}ms`, '--i': i } as CSSProperties}
        >
          <span className="wl-stack__code dg-mono">{s.code}</span>
          <span className="wl-stack__copy">
            <span className="wl-stack__title">{s.title}</span>
            <span className="wl-stack__text">{s.text}</span>
          </span>
          {i < STACK.length - 1 && <span className="wl-stack__wire" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------------------------

export function SpecSheet() {
  return (
    <dl className="wl-spec" data-reveal>
      {SPEC_SHEET.map((r) => (
        <div key={r.label} className="wl-spec__row">
          <dt className="dg-mark">{r.label}</dt>
          <dd className="dg-mono">{r.value}</dd>
          <dd className="wl-spec__note">
            {r.note === 'TUNE' ? <span className="dg-mark wl-spec__tune">Tunable</span> : r.note}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export const HONESTY = [
  'There is nothing to buy. Nothing here is an offer, a sale or a promise of future value.',
  'The bridge is federated and carries devnet assets only. No mainnet funds, ever.',
  'Parameters marked Tunable can change by governance.',
  'A spot on the waitlist only sets the order of early access.',
];
