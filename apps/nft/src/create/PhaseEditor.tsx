/**
 * Mint phases editor (P15 §4 step 3, creator panel "Edit phases"): name, start, end, price,
 * wallet limit and an optional allowlist (CSV or pasted lines, validated as `maw1…` wallets,
 * reduced to a merkle root). Times are entered in the device time zone; the chain compares them
 * with block time.
 */
import { DENOM } from '@degen/config';
import { Button, Checkbox, IconButton, Input, Textarea, cn, sanitizeAmountTyping } from '@degen/ui';
import { Plus, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { allowlistRoot, parseAllowlistCsv } from '../lib/allowlist';
import { parseDegen } from '../lib/money';
import {
  fromLocalInput,
  toLocalInput,
  validatePhases,
  type PhaseDraft,
  type PhaseIssue,
} from '../lib/phases';

export interface PhaseForm extends PhaseDraft {
  /** raw allowlist text as typed or loaded */
  allowlistText: string;
  /** stable key for React lists */
  key: string;
}

let seq = 0;
export function newPhase(prev: PhaseForm | undefined, now: number): PhaseForm {
  const start = prev ? (prev.end ?? prev.start + 3_600_000) : now + 15 * 60_000;
  return {
    key: `p${++seq}`,
    name: prev ? 'Public' : 'Allowlist',
    start: Math.ceil(start / 60_000) * 60_000,
    end: null,
    price: '0',
    perWalletLimit: prev ? 5 : 2,
    allowlist: [],
    allowlistText: '',
  };
}

/** Form state → drafts with parsed allowlists. */
export function toDrafts(forms: readonly PhaseForm[]): PhaseDraft[] {
  return forms.map((f) => ({ ...f, allowlist: parseAllowlistCsv(f.allowlistText).addresses }));
}

export const priceOk = (p: string) => {
  const v = parseDegen(p);
  return v !== null && v >= 0n;
};

export function phaseIssues(forms: readonly PhaseForm[], now: number): PhaseIssue[] {
  const issues = validatePhases(toDrafts(forms), now, priceOk);
  forms.forEach((f, i) => {
    const parsed = parseAllowlistCsv(f.allowlistText);
    if (parsed.invalid.length)
      issues.push({
        index: i,
        message: `${parsed.invalid.length} allowlist lines are not wallet addresses`,
      });
    if (parsed.addresses.length > 10_000)
      issues.push({ index: i, message: 'An allowlist holds at most 10,000 addresses' });
  });
  return issues;
}

function AllowlistField({ f, onChange }: { f: PhaseForm; onChange: (text: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseAllowlistCsv(f.allowlistText), [f.allowlistText]);
  const root = useMemo(
    () =>
      parsed.addresses.length && parsed.addresses.length <= 10_000
        ? allowlistRoot(parsed.addresses)
        : null,
    [parsed.addresses],
  );
  return (
    <div className="grid gap-2">
      <Textarea
        label="Allowlist (optional)"
        hint="One maw1… address per line, or a CSV with an address column. Empty = public phase."
        rows={4}
        className="font-mono text-12"
        value={f.allowlistText}
        onChange={(e) => onChange(e.target.value.slice(0, 1_200_000))}
      />
      <div className="flex flex-wrap items-center gap-3 text-12 text-bone-faint">
        <Button
          size="sm"
          variant="ghost"
          icon={<Upload size={14} />}
          onClick={() => fileRef.current?.click()}
        >
          Load CSV
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          className="dg-sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) onChange((await file.text()).slice(0, 1_200_000));
            e.target.value = '';
          }}
        />
        {parsed.addresses.length > 0 && (
          <span>
            {parsed.addresses.length} addresses
            {parsed.duplicates > 0 && ` · ${parsed.duplicates} duplicates dropped`}
            {root && <span className="font-mono"> · root {root.slice(0, 10)}…</span>}
          </span>
        )}
      </div>
      {parsed.invalid.length > 0 && (
        <p role="alert" className="m-0 text-12 text-down">
          Not wallet addresses:{' '}
          {parsed.invalid
            .slice(0, 5)
            .map((x) => `line ${x.line}`)
            .join(', ')}
          {parsed.invalid.length > 5 && ` and ${parsed.invalid.length - 5} more`}
        </p>
      )}
    </div>
  );
}

export function PhaseEditor({
  forms,
  onChange,
  now,
  issues,
}: {
  forms: PhaseForm[];
  onChange: (next: PhaseForm[]) => void;
  now: number;
  issues: PhaseIssue[];
}) {
  const update = (i: number, patch: Partial<PhaseForm>) =>
    onChange(forms.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const global = issues.filter((x) => x.index < 0);
  return (
    <div className="grid gap-3">
      {forms.map((f, i) => {
        const mine = issues.filter((x) => x.index === i);
        const last = i === forms.length - 1;
        return (
          <fieldset
            key={f.key}
            className={cn('nft-phase gap-3 p-card', mine.length > 0 && 'nft-phase--bad')}
          >
            <legend className="flex items-center gap-2 px-1">
              <span className="text-13 font-semibold text-bone">Phase {i + 1}</span>
              {forms.length > 1 && (
                <IconButton
                  label={`Remove phase ${i + 1}`}
                  size="sm"
                  onClick={() => onChange(forms.filter((_, j) => j !== i))}
                >
                  <Trash2 size={14} strokeWidth={1.5} />
                </IconButton>
              )}
            </legend>
            <div className="grid gap-3 md:grid-cols-2">
              <Input
                label="Name"
                maxLength={32}
                value={f.name}
                onChange={(e) => update(i, { name: e.target.value })}
              />
              <Input
                label="Price"
                mono
                inputMode="decimal"
                value={f.price}
                onChange={(e) =>
                  update(i, { price: sanitizeAmountTyping(e.target.value, DENOM.exponent) })
                }
                suffix={DENOM.display}
                hint="0 = free mint"
              />
              <Input
                label="Start"
                type="datetime-local"
                value={toLocalInput(f.start)}
                onChange={(e) => update(i, { start: fromLocalInput(e.target.value) })}
              />
              <div className="grid gap-1">
                <Input
                  label="End"
                  type="datetime-local"
                  disabled={f.end === null}
                  value={f.end === null ? '' : toLocalInput(f.end)}
                  onChange={(e) => update(i, { end: fromLocalInput(e.target.value) })}
                />
                {last && (
                  <Checkbox
                    label="Open-ended (until sold out)"
                    checked={f.end === null}
                    onChange={(v) => update(i, { end: v ? null : f.start + 86_400_000 })}
                  />
                )}
              </div>
              <Input
                label="Per wallet limit"
                mono
                inputMode="numeric"
                value={String(f.perWalletLimit)}
                onChange={(e) =>
                  update(i, {
                    perWalletLimit: Number(e.target.value.replace(/\D/g, '').slice(0, 6) || '0'),
                  })
                }
                hint="0 = no limit"
              />
            </div>
            <AllowlistField f={f} onChange={(allowlistText) => update(i, { allowlistText })} />
            {mine.map((x) => (
              <p key={x.message} role="alert" className="m-0 text-13 text-down">
                {x.message}
              </p>
            ))}
          </fieldset>
        );
      })}
      {global.map((x) => (
        <p key={x.message} role="alert" className="m-0 text-13 text-down">
          {x.message}
        </p>
      ))}
      {forms.length < 10 && (
        <Button
          variant="secondary"
          icon={<Plus size={14} />}
          onClick={() => {
            const prev = forms[forms.length - 1];
            // closing an open-ended previous phase one hour after its start
            const closed =
              prev && prev.end === null ? { ...prev, end: prev.start + 3_600_000 } : prev;
            const head = closed ? [...forms.slice(0, -1), closed] : forms;
            onChange([...head, newPhase(closed, now)]);
          }}
        >
          Add phase
        </Button>
      )}
    </div>
  );
}
