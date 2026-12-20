/**
 * Filters in a bottom sheet (P12 §1): min/max liquidity, mcap, age, txns, volume, makers; status;
 * has socials; hide tokens whose creator holds more than N %. Named presets live in localStorage.
 */
import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { DENOM } from '@degen/config';
import type { Window } from '@degen/types';
import {
  Button,
  Checkbox,
  IconButton,
  Input,
  SegmentedControl,
  Sheet,
  StencilLabel,
} from '@degen/ui';
import {
  EMPTY_FILTERS,
  RANGE_KEYS,
  RANGE_KIND,
  activeFilterCount,
  cleanFilters,
  type Filters,
  type RangeKey,
  type StatusFilter,
} from '../lib/filters';
import { deletePreset, presetFilters, savePreset, type FilterPreset } from '../lib/presets';
import { WINDOW_LABEL } from './TokenTable';

const LABEL: Record<RangeKey, string> = {
  liquidity: 'Liquidity',
  mcap: 'Market cap',
  age: 'Age',
  txns: 'Txns',
  volume: 'Volume',
  makers: 'Makers',
};

function unitOf(k: RangeKey, w: Window): string {
  if (k === 'age') return 'min';
  if (RANGE_KIND[k] === 'dec') return DENOM.display;
  if (k === 'txns' || k === 'makers') return WINDOW_LABEL[w];
  return '';
}

export interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  value: Filters;
  window: Window;
  onApply: (f: Filters) => void;
  presets: FilterPreset[];
  onPresetsChange: (p: FilterPreset[]) => void;
}

export function FilterSheet({
  open,
  onClose,
  value,
  window: w,
  onApply,
  presets,
  onPresetsChange,
}: FilterSheetProps) {
  const [draft, setDraft] = useState<Filters>(value);
  const [name, setName] = useState('');
  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  const setBound = (k: RangeKey, side: 'min' | 'max', v: string) =>
    setDraft((d) => ({ ...d, [k]: { ...d[k], [side]: v === '' ? null : v } }));

  const apply = (f: Filters) => {
    onApply(cleanFilters(f));
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow="[ FILTERS ]"
      title="Filter tokens"
      description={`Txns, volume and makers use the ${WINDOW_LABEL[w]} window.`}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="ghost" onClick={() => setDraft(EMPTY_FILTERS)}>
            Reset
          </Button>
          <Button variant="primary" onClick={() => apply(draft)}>
            Apply
            {activeFilterCount(cleanFilters(draft)) > 0
              ? ` (${activeFilterCount(cleanFilters(draft))})`
              : ''}
          </Button>
        </div>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          apply(draft);
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {RANGE_KEYS.map((k) => (
            <fieldset key={k} className="grid gap-1">
              <legend className="mark mb-1">
                {LABEL[k]}{' '}
                {unitOf(k, w) && <span className="text-bone-faint">· {unitOf(k, w)}</span>}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label={`Min ${LABEL[k].toLowerCase()}`}
                  hideLabel
                  mono
                  inputMode={RANGE_KIND[k] === 'dec' ? 'decimal' : 'numeric'}
                  placeholder="Min"
                  value={draft[k].min ?? ''}
                  onChange={(e) => setBound(k, 'min', e.target.value)}
                />
                <Input
                  label={`Max ${LABEL[k].toLowerCase()}`}
                  hideLabel
                  mono
                  inputMode={RANGE_KIND[k] === 'dec' ? 'decimal' : 'numeric'}
                  placeholder="Max"
                  value={draft[k].max ?? ''}
                  onChange={(e) => setBound(k, 'max', e.target.value)}
                />
              </div>
            </fieldset>
          ))}
        </div>

        <div className="grid gap-2">
          <span className="mark">Status</span>
          <SegmentedControl<StatusFilter>
            label="Status"
            value={draft.status}
            onChange={(status) => setDraft((d) => ({ ...d, status }))}
            options={[
              { value: 'all', label: 'All' },
              { value: 'curve', label: 'On curve' },
              { value: 'pool', label: 'In pool' },
            ]}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
          <Checkbox
            checked={draft.socials}
            onChange={(socials) => setDraft((d) => ({ ...d, socials }))}
            label="Has socials"
          />
          <Input
            label="Hide if creator holds more than"
            mono
            inputMode="decimal"
            suffix="%"
            placeholder="e.g. 10"
            value={draft.maxCreatorPct ?? ''}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                maxCreatorPct: e.target.value === '' ? null : e.target.value,
              }))
            }
          />
        </div>

        <div className="grid gap-2 border-t border-line pt-3">
          <StencilLabel tone="faint">Presets</StencilLabel>
          <div className="flex gap-2">
            <Input
              label="Preset name"
              hideLabel
              placeholder="Name this filter set"
              maxLength={24}
              value={name}
              onChange={(e) => setName(e.target.value)}
              wrapperClassName="flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={name.trim() === ''}
              onClick={() => {
                onPresetsChange(savePreset(presets, name, cleanFilters(draft)));
                setName('');
              }}
            >
              Save
            </Button>
          </div>
          {presets.length > 0 ? (
            <ul className="grid gap-1">
              {presets.map((p) => (
                <li key={p.name} className="flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => apply(presetFilters(p))}
                  >
                    {p.name}
                  </Button>
                  <IconButton
                    size="sm"
                    label={`Delete preset ${p.name}`}
                    onClick={() => onPresetsChange(deletePreset(presets, p.name))}
                  >
                    <Trash2 size={14} strokeWidth={1.5} />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-13 text-bone-faint">
              Saved presets stay in this browser. Share a filter set by copying the page link.
            </p>
          )}
        </div>
      </form>
    </Sheet>
  );
}
