/**
 * A tx in plain words (P09 §1): every message through the SDK decoder (`decodeMsg`), its fields with
 * links, events folded, raw JSON collapsed. Decoded strings are already cleaned by the SDK; anything
 * else from the chain (event attributes, raw log) is cleaned here before display.
 */
import { useState } from 'react';
import {
  addressKind,
  cleanText,
  stripUnsafe,
  toHex,
  type DecodedField,
  type DecodedMsg,
} from '@degen/sdk';
import { Badge, Button, MonoValue, safeHttpUrl } from '@degen/ui';
import { Addr } from './kit';

function FieldValue({ f }: { f: DecodedField }) {
  if (f.kind === 'address' && addressKind(f.value)) return <Addr address={f.value} />;
  if (f.kind === 'url') {
    const url = safeHttpUrl(f.value);
    return url ? (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="text-chem break-all"
      >
        {f.value}
      </a>
    ) : (
      <span className="break-all">{f.value}</span>
    );
  }
  if (f.kind === 'amount' || f.kind === 'number' || f.kind === 'bytes' || f.kind === 'denom')
    return <MonoValue className="break-all">{f.value}</MonoValue>;
  return <span className="break-words">{f.value}</span>;
}

const RISK_TONE = { normal: undefined, warn: 'wait', danger: 'down' } as const;

export function DecodedMessage({ msg, index }: { msg: DecodedMsg; index: number }) {
  return (
    <article
      className="notch border border-line bg-mud-900 p-card"
      data-testid="decoded-msg"
      data-type-url={msg.typeUrl}
    >
      <header className="flex flex-wrap items-center gap-2 pb-2">
        <span className="dg-mono text-12 text-bone-faint">#{index + 1}</span>
        <h3 className="text-16 font-semibold text-bone">{msg.title}</h3>
        {msg.risk !== 'normal' && (
          <Badge tone={RISK_TONE[msg.risk]} title={msg.riskReason}>
            {msg.risk === 'danger' ? 'CHECK' : 'NOTE'}
          </Badge>
        )}
      </header>
      <p className="pb-3 text-14 text-bone">{msg.summary}</p>
      <dl className="grid grid-cols-1 gap-x-gap md:grid-cols-[minmax(110px,180px)_1fr]">
        {msg.fields.map((f, i) => (
          <div key={`${f.label}-${i}`} className="contents">
            <dt className="pt-1.5 text-12 uppercase tracking-wide text-bone-faint">{f.label}</dt>
            <dd className="min-w-0 pb-1.5 text-14 text-bone md:pt-1.5">
              <FieldValue f={f} />
            </dd>
          </div>
        ))}
      </dl>
      <p className="pt-2 dg-mono text-12 text-bone-faint break-all">{msg.typeUrl}</p>
    </article>
  );
}

export function DecodedMessages({ msgs }: { msgs: DecodedMsg[] }) {
  return (
    <div className="flex flex-col gap-gap">
      {msgs.map((m, i) => (
        <DecodedMessage key={i} msg={m} index={i} />
      ))}
    </div>
  );
}

export interface TxEventView {
  type: string;
  index?: number;
  attributes: unknown;
}

/** Event attributes as `[key, value]` pairs from either `{key,value}[]` or a plain object. */
export function eventPairs(attrs: unknown): Array<[string, string]> {
  if (Array.isArray(attrs))
    return attrs
      .filter((a): a is { key: unknown; value: unknown } => !!a && typeof a === 'object')
      .map((a) => [cleanText(String(a.key ?? ''), 80), cleanText(String(a.value ?? ''), 600)]);
  if (attrs && typeof attrs === 'object')
    return Object.entries(attrs as Record<string, unknown>).map(([k, v]) => [
      cleanText(k, 80),
      cleanText(typeof v === 'string' ? v : JSON.stringify(v), 600),
    ]);
  return [];
}

export function EventsList({ events }: { events: TxEventView[] }) {
  if (events.length === 0)
    return (
      <p className="text-14 text-bone-dim">No events stored for this tx (kept for 30 days).</p>
    );
  return (
    <div className="flex flex-col gap-1">
      {events.map((e, i) => (
        <details key={`${e.type}-${e.index ?? i}`} className="border border-line bg-mud-900">
          <summary className="cursor-pointer px-3 py-2 dg-mono text-13 text-bone">
            {cleanText(e.type, 80)}
          </summary>
          <dl className="grid grid-cols-1 gap-x-gap px-3 pb-2 md:grid-cols-[minmax(110px,200px)_1fr]">
            {eventPairs(e.attributes).map(([k, v], j) => (
              <div key={`${k}-${j}`} className="contents">
                <dt className="dg-mono text-12 text-bone-faint">{k}</dt>
                <dd className="dg-mono text-12 text-bone break-all">{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>
  );
}

/** Raw JSON behind a button: rendered as text (never HTML), cleaned of unsafe characters. */
export function RawJson({ value, label = 'Raw JSON' }: { value: unknown; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? `Hide ${label.toLowerCase()}` : label}
      </Button>
      {open && (
        <pre className="mt-2 max-h-[480px] overflow-auto border border-line bg-mud-950 p-3 dg-mono text-12 text-bone-dim">
          {cleanJson(value)}
        </pre>
      )}
    </div>
  );
}

function cleanJson(value: unknown): string {
  const text = JSON.stringify(
    value,
    (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? `0x${toHex(v)}` : v,
    2,
  );
  // keeps newlines and indentation, drops control, bidi and zero-width characters
  return stripUnsafe(text ?? '');
}
