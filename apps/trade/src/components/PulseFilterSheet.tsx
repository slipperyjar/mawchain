/**
 * Filters of one Pulse column (P13 §2): age, mcap, 24 h volume, holders, top 10 % max, creator %
 * max, snipers max, socials, include/exclude keywords, image only. Mcap/holders/creator/socials go
 * to the API query; the rest is applied to the column live.
 */
import { DENOM } from '@degen/config';
import { useEffect, useState } from 'react';
import type { PulseColumn } from '@degen/types';
import { Button, Checkbox, Input, Select } from '@degen/ui';
import { Dialog } from './Dialog';
import {
  COLUMN_TITLE,
  parseKeywords,
  sanitizeFilters,
  type PulseFilterState,
} from '../lib/pulse-filters';

interface Draft {
  minAgeMin: string;
  maxAgeMin: string;
  minMcap: string;
  maxMcap: string;
  minVolume: string;
  maxVolume: string;
  minHolders: string;
  maxTop10Pct: string;
  maxCreatorPct: string;
  maxSnipers: string;
  hasSocials: '' | 'yes' | 'no';
  include: string;
  exclude: string;
  imageOnly: boolean;
}

const str = (v: string | number | undefined) => (v === undefined ? '' : String(v));

function toDraft(f: PulseFilterState): Draft {
  return {
    minAgeMin: str(f.minAgeMin),
    maxAgeMin: str(f.maxAgeMin),
    minMcap: str(f.minMcap),
    maxMcap: str(f.maxMcap),
    minVolume: str(f.minVolume),
    maxVolume: str(f.maxVolume),
    minHolders: str(f.minHolders),
    maxTop10Pct: str(f.maxTop10Pct),
    maxCreatorPct: str(f.maxCreatorPct),
    maxSnipers: str(f.maxSnipers),
    hasSocials: f.hasSocials === undefined ? '' : f.hasSocials ? 'yes' : 'no',
    include: (f.include ?? []).join(', '),
    exclude: (f.exclude ?? []).join(', '),
    imageOnly: f.imageOnly === true,
  };
}

const INT_RE = /^\d{1,9}$/;
const DEC_RE = /^\d{1,24}(\.\d{1,18})?$/;

/** Draft → filter state; returns the names of fields that do not parse. */
export function fromDraft(d: Draft): { filters: PulseFilterState; bad: string[] } {
  const bad: string[] = [];
  const raw: Record<string, unknown> = {};
  const int = (k: keyof Draft) => {
    const v = String(d[k]).trim();
    if (!v) return;
    if (INT_RE.test(v)) raw[k] = Number(v);
    else bad.push(k);
  };
  const dec = (k: keyof Draft) => {
    const v = String(d[k]).trim();
    if (!v) return;
    if (DEC_RE.test(v)) raw[k] = v;
    else bad.push(k);
  };
  int('minAgeMin');
  int('maxAgeMin');
  int('minHolders');
  int('maxSnipers');
  dec('minMcap');
  dec('maxMcap');
  dec('minVolume');
  dec('maxVolume');
  dec('maxTop10Pct');
  dec('maxCreatorPct');
  if (d.hasSocials) raw.hasSocials = d.hasSocials === 'yes';
  if (d.imageOnly) raw.imageOnly = true;
  raw.include = parseKeywords(d.include);
  raw.exclude = parseKeywords(d.exclude);
  return { filters: sanitizeFilters(raw), bad };
}

export interface PulseFilterSheetProps {
  col: PulseColumn | null;
  value: PulseFilterState;
  onApply: (f: PulseFilterState) => void;
  onClose: () => void;
}

export function PulseFilterSheet({ col, value, onApply, onClose }: PulseFilterSheetProps) {
  const [d, setD] = useState<Draft>(() => toDraft(value));
  useEffect(() => {
    if (col) setD(toDraft(value));
  }, [col, value]);
  const { filters, bad } = fromDraft(d);
  const err = (k: keyof Draft) => (bad.includes(k) ? 'Invalid number' : undefined);
  const field = (k: keyof Draft, label: string, suffix?: string) => (
    <Input
      label={label}
      mono
      inputMode="decimal"
      suffix={suffix}
      value={String(d[k])}
      error={err(k)}
      onChange={(e) => setD({ ...d, [k]: e.target.value })}
    />
  );
  return (
    <Dialog
      open={col !== null}
      onClose={onClose}
      eyebrow="Filters"
      title={col ? COLUMN_TITLE[col] : 'Filters'}
      size="md"
      footer={
        <div className="flex w-full gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              onApply({});
              onClose();
            }}
          >
            Reset
          </Button>
          <Button
            variant="primary"
            className="ml-auto"
            disabled={bad.length > 0}
            onClick={() => {
              onApply(filters);
              onClose();
            }}
          >
            Apply
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-gap">
        {field('minAgeMin', 'Age from', 'min')}
        {field('maxAgeMin', 'Age to', 'min')}
        {field('minMcap', 'Mcap from', DENOM.display)}
        {field('maxMcap', 'Mcap to', DENOM.display)}
        {field('minVolume', 'Volume 24h from', DENOM.display)}
        {field('maxVolume', 'Volume 24h to', DENOM.display)}
        {field('minHolders', 'Holders from')}
        {field('maxSnipers', 'Snipers at most')}
        {field('maxTop10Pct', 'Top 10 at most', '%')}
        {field('maxCreatorPct', 'Creator at most', '%')}
        <Select
          label="Socials"
          value={d.hasSocials}
          onChange={(e) => setD({ ...d, hasSocials: e.target.value as Draft['hasSocials'] })}
          options={[
            { value: '', label: 'Any' },
            { value: 'yes', label: 'With socials' },
            { value: 'no', label: 'Without socials' },
          ]}
        />
        <div className="flex items-end pb-2">
          <Checkbox
            checked={d.imageOnly}
            onChange={(v) => setD({ ...d, imageOnly: v })}
            label="Image only"
          />
        </div>
        <Input
          label="Include keywords"
          hint="Ticker or name contains any of them"
          value={d.include}
          onChange={(e) => setD({ ...d, include: e.target.value })}
          wrapperClassName="col-span-2"
        />
        <Input
          label="Exclude keywords"
          value={d.exclude}
          onChange={(e) => setD({ ...d, exclude: e.target.value })}
          wrapperClassName="col-span-2"
        />
      </div>
    </Dialog>
  );
}
