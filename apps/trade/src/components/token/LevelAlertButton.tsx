/** Price or mcap level alert for this token (P13 §4); listed and removed in Settings → Alerts. */
import { DENOM } from '@degen/config';
import { useState } from 'react';
import { BellPlus } from 'lucide-react';
import type { TokenWithStats } from '@degen/types';
import { Button, Input, SegmentedControl, cleanText, toast } from '@degen/ui';
import { Dialog } from '../Dialog';
import { MAX_LEVEL_ALERTS, directionFor, type LevelMetric } from '../../lib/alerts';
import { useSettings } from '../../state/settings';

const DEC_RE = /^\d{1,30}(\.\d{1,18})?$/;

function newId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function LevelAlertButton({ token }: { token: TokenWithStats }) {
  const addLevel = useSettings((s) => s.addLevel);
  const [open, setOpen] = useState(false);
  const [metric, setMetric] = useState<LevelMetric>('mcap');
  const [level, setLevel] = useState('');
  const current = metric === 'price' ? token.stats.priceQuote : token.stats.mcapQuote;
  const valid = DEC_RE.test(level.trim());
  const symbol = cleanText(token.symbol, 12);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon={<BellPlus size={14} strokeWidth={1.5} />}
        onClick={() => setOpen(true)}
      >
        Alert
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Alert on $${symbol}`} size="sm">
        <form
          className="grid gap-gap"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid || !token.ta) return;
            const v = level.trim();
            const ok = addLevel({
              id: newId(),
              ta: token.ta,
              symbol,
              metric,
              direction: directionFor(current, v),
              level: v,
              createdAt: Date.now(),
              firedAt: null,
            });
            if (!ok) toast.error(`Up to ${MAX_LEVEL_ALERTS} level alerts`);
            else {
              toast.success(
                `Alert set: ${metric} ${directionFor(current, v)} ${v} ${DENOM.display}`,
              );
              setOpen(false);
              setLevel('');
            }
          }}
        >
          <SegmentedControl
            label="Metric"
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'mcap', label: 'Mcap' },
              { value: 'price', label: 'Price' },
            ]}
          />
          <Input
            label={`Level (now ${current})`}
            mono
            inputMode="decimal"
            suffix={DENOM.display}
            value={level}
            error={level && !valid ? 'Enter a number' : undefined}
            onChange={(e) => setLevel(e.target.value)}
          />
          <p className="text-13 text-bone-dim">
            Fires once when the {metric} crosses the level, while a terminal tab is open.
          </p>
          <Button type="submit" variant="primary" disabled={!valid} block>
            Set alert
          </Button>
        </form>
      </Dialog>
    </>
  );
}
