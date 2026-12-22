/**
 * The head of every Bridge page (03 §11.2): a mono eyebrow, a display title in sentence case and
 * one lead line.
 */
import type { ReactNode } from 'react';
import { Eyebrow } from '@degen/ui';

export function PageHead({
  eyebrow,
  title,
  lead,
}: {
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
}) {
  return (
    <header className="bridge-head">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="bridge-h1">{title}</h1>
      {lead && <p className="bridge-lead">{lead}</p>}
    </header>
  );
}

/** A status word with a dot: `ok` (open, backed, arrived), `live` (in flight), `wait`, `down`. */
export function StateTag({
  tone,
  children,
  ...rest
}: {
  tone: 'ok' | 'live' | 'wait' | 'down' | 'faint';
  children: ReactNode;
} & Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'>) {
  return (
    <span
      className={tone === 'faint' ? 'bridge-state' : `bridge-state bridge-state--${tone}`}
      {...rest}
    >
      {children}
    </span>
  );
}
