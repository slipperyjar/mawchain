/**
 * Trait filters (P15 §2): multi-select per trait type with item counts and the trait floor
 * (cheapest listing carrying the value). The selection lives in the URL (`traits=`), so a filtered
 * view is a shareable link. Trait text is untrusted: cleaned, rendered as text.
 */
import type { NftTrait } from '@degen/sdk';
import { Checkbox, cleanText, formatCount, Input } from '@degen/ui';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { toggleTrait, type TraitSelection } from '../../lib/filters';
import { fmtDegen } from '../../lib/money';

function TraitGroup({
  trait,
  selected,
  onToggle,
}: {
  trait: NftTrait;
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const [q, setQ] = useState('');
  const type = cleanText(trait.trait_type, 64);
  const values = q
    ? trait.values.filter((v) => v.value.toLowerCase().includes(q.trim().toLowerCase()))
    : trait.values;
  return (
    <details className="group border-b border-line py-2" open={selected.length > 0}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-14 text-bone">
        <span className="truncate">
          {type}
          {selected.length > 0 && (
            <span className="ml-2 font-mono text-12 text-chem">{selected.length}</span>
          )}
        </span>
        <span className="flex items-center gap-2 text-12 text-bone-faint">
          {trait.values.length}
          <ChevronDown
            size={14}
            strokeWidth={1.5}
            className="transition-transform group-open:rotate-180"
            aria-hidden
          />
        </span>
      </summary>
      {trait.values.length > 12 && (
        <Input
          label={`Search ${type}`}
          hideLabel
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          wrapperClassName="my-2"
        />
      )}
      <ul className="grid max-h-72 gap-1 overflow-y-auto">
        {values.map((v) => (
          <li key={v.value} className="flex items-center justify-between gap-2">
            <Checkbox
              checked={selected.includes(v.value)}
              onChange={() => onToggle(v.value)}
              label={<span className="truncate">{cleanText(v.value, 64)}</span>}
            />
            <span className="shrink-0 text-right font-mono text-12 text-bone-faint">
              {formatCount(v.count)}
              {v.floor && <span className="block text-bone-dim">{fmtDegen(v.floor)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function TraitFilters({
  traits,
  selection,
  onChange,
}: {
  traits: NftTrait[];
  selection: TraitSelection;
  onChange: (next: TraitSelection) => void;
}) {
  if (traits.length === 0) return <p className="mark m-0 py-2">[ NO TRAITS ]</p>;
  return (
    <div className="grid">
      {traits.map((t) => (
        <TraitGroup
          key={t.trait_type}
          trait={t}
          selected={selection[t.trait_type] ?? []}
          onToggle={(value) => onChange(toggleTrait(selection, t.trait_type, value))}
        />
      ))}
    </div>
  );
}

/** Chips of the current selection, each removable, plus Clear all. */
export function TraitChips({
  selection,
  onChange,
}: {
  selection: TraitSelection;
  onChange: (next: TraitSelection) => void;
}) {
  const pairs = Object.entries(selection).flatMap(([type, values]) =>
    values.map((value) => ({ type, value })),
  );
  if (pairs.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {pairs.map((p) => (
        <button
          key={`${p.type}:${p.value}`}
          type="button"
          onClick={() => onChange(toggleTrait(selection, p.type, p.value))}
          className="border border-chem px-2 py-0.5 text-13 text-bone hover:bg-chem-soft"
          aria-label={`Remove filter ${p.type}: ${p.value}`}
        >
          <span className="text-bone-faint">{cleanText(p.type, 32)}:</span> {cleanText(p.value, 32)}{' '}
          ×
        </button>
      ))}
      <button type="button" className="text-13 text-chem" onClick={() => onChange({})}>
        Clear all
      </button>
    </div>
  );
}
