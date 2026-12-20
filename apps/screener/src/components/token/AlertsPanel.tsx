/**
 * Price alerts on the token page (P12 §2): set a price or mcap level, get a browser notification
 * when it is crossed. Stored in this browser only and checked only while a screener tab is open.
 */
import { useState } from 'react';
import { Bell, BellRing, RotateCcw, Trash2 } from 'lucide-react';
import { DENOM } from '@degen/config';
import { sanitizeAmountTyping } from '@degen/sdk/amount';
import type { TokenWithStats } from '@degen/types';
import {
  Button,
  IconButton,
  Input,
  NotchedCard,
  SegmentedControl,
  TimeAgo,
  cleanText,
  formatCompact,
  formatPrice,
  toast,
} from '@degen/ui';
import {
  createAlert,
  notificationPermission,
  requestNotifyPermission,
  type AlertMetric,
  type NotifyPermission,
} from '../../lib/alerts';
import { alertSummary, noteObservation, useAlerts } from '../../data/alerts';

const LEVEL_DECIMALS = 18;

export function AlertsPanel({ token }: { token: TokenWithStats }) {
  const ta = token.ta as string;
  const all = useAlerts((s) => s.list);
  const add = useAlerts((s) => s.add);
  const remove = useAlerts((s) => s.remove);
  const rearm = useAlerts((s) => s.rearm);
  const mine = all.filter((a) => a.ta === ta);
  const [metric, setMetric] = useState<AlertMetric>('price');
  const [level, setLevel] = useState('');
  const [perm, setPerm] = useState<NotifyPermission>(() => notificationPermission());
  const symbol = cleanText(token.symbol, 12) || '???';
  const current = metric === 'price' ? token.stats.priceQuote : token.stats.mcapQuote;

  const create = async () => {
    let p = perm;
    if (p === 'default') {
      p = await requestNotifyPermission();
      setPerm(p);
    }
    try {
      const a = createAlert({ ta, symbol, metric, level: level.trim(), current }, Date.now());
      if (!add(a)) {
        toast.error('Alert limit reached. Remove an old alert first.');
        return;
      }
      noteObservation(ta, { price: token.stats.priceQuote, mcap: token.stats.mcapQuote });
      setLevel('');
      toast.success(`Alert set: ${alertSummary(a)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Invalid level');
    }
  };

  return (
    <NotchedCard
      title={
        <span className="flex items-center gap-2">
          <Bell size={15} strokeWidth={1.5} aria-hidden /> Price alerts
        </span>
      }
    >
      <div className="grid gap-2">
        <SegmentedControl<AlertMetric>
          label="Alert on"
          size="sm"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'price', label: 'Price' },
            { value: 'mcap', label: 'MCap' },
          ]}
        />
        <div className="flex items-end gap-2">
          <Input
            label={`${metric === 'price' ? 'Price' : 'MCap'} level, ${DENOM.display}`}
            inputMode="decimal"
            mono
            placeholder={metric === 'price' ? formatPrice(current) : formatCompact(current)}
            value={level}
            onChange={(e) => setLevel(sanitizeAmountTyping(e.target.value, LEVEL_DECIMALS))}
            wrapperClassName="flex-1"
          />
          <Button disabled={!level.trim()} onClick={() => void create()}>
            Set alert
          </Button>
        </div>
        <p className="m-0 text-12 text-bone-faint">
          Alerts live in this browser and only ring while a screener tab stays open. No server, no
          push when the tab is closed.
          {perm === 'denied' &&
            ' Notifications are blocked for this site, so alerts show in the page only.'}
          {perm === 'unsupported' &&
            ' This browser has no notifications, so alerts show in the page only.'}
        </p>
        {mine.length > 0 && (
          <ul className="m-0 grid list-none gap-1 p-0">
            {mine.map((a) => (
              <li
                key={a.id}
                className="flex items-center justify-between gap-2 border border-line bg-mud-900 px-2 py-1 text-13"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {a.firedAt ? (
                    <BellRing
                      size={14}
                      strokeWidth={1.5}
                      className="text-wait"
                      aria-label="Fired"
                    />
                  ) : (
                    <Bell size={14} strokeWidth={1.5} className="text-chem" aria-label="Armed" />
                  )}
                  <span className="truncate">
                    {a.metric === 'price' ? 'Price' : 'MCap'} {a.direction === 'above' ? '≥' : '≤'}{' '}
                    <span className="font-mono">
                      {a.metric === 'price' ? formatPrice(a.level) : formatCompact(a.level)}
                    </span>
                  </span>
                  {a.firedAt && <TimeAgo ts={a.firedAt} className="text-bone-faint" />}
                </span>
                <span className="flex shrink-0">
                  {a.firedAt && (
                    <IconButton
                      size="sm"
                      label="Re-arm alert"
                      onClick={() => {
                        const now = { price: token.stats.priceQuote, mcap: token.stats.mcapQuote };
                        noteObservation(ta, now);
                        rearm(a.id, now);
                      }}
                    >
                      <RotateCcw size={14} strokeWidth={1.5} />
                    </IconButton>
                  )}
                  <IconButton size="sm" label="Delete alert" onClick={() => remove(a.id)}>
                    <Trash2 size={14} strokeWidth={1.5} />
                  </IconButton>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </NotchedCard>
  );
}
