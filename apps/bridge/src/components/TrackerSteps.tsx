/** The tracker's step list: done, active (live dot), waiting, failed. */
import { Check, Circle, X } from 'lucide-react';
import { Spinner, cn } from '@degen/ui';
import type { Step } from '../lib/track.ts';

const ICON = {
  done: <Check size={16} strokeWidth={2} aria-hidden />,
  failed: <X size={16} strokeWidth={2} aria-hidden />,
  todo: <Circle size={8} strokeWidth={2} aria-hidden />,
} as const;

export function TrackerSteps({ steps }: { steps: Step[] }) {
  return (
    <ol className="bridge-steps" aria-label="Transfer steps">
      {steps.map((s, i) => (
        <li
          key={s.key}
          className={cn('bridge-step', `bridge-step--${s.state}`)}
          aria-current={s.state === 'active' ? 'step' : undefined}
          data-testid={`step-${s.key}`}
          data-state={s.state}
        >
          <span className="bridge-step__mark">
            {s.state === 'active' ? <Spinner label={`${s.label} in progress`} /> : ICON[s.state]}
          </span>
          <span className="bridge-step__body">
            <span className="bridge-step__label">
              <span className="bridge-step__index">{String(i + 1).padStart(2, '0')}</span>
              {s.label}
            </span>
            {s.detail && <span className="bridge-step__detail">{s.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
