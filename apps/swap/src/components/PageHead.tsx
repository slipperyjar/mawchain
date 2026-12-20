/**
 * The head of every Swap page (03 §11.2): a mono eyebrow, a display title in sentence case and
 * one lead line. `aside` sits on the right on wide screens and wraps under the title on phones.
 */
import type { ReactNode } from 'react';
import { Eyebrow } from '@degen/ui';

export interface PageHeadProps {
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
  aside?: ReactNode;
  /** extra line under the lead (the connected wallet on Positions) */
  children?: ReactNode;
}

export function PageHead({ eyebrow, title, lead, aside, children }: PageHeadProps) {
  return (
    <header className="swap-head">
      <Eyebrow>{eyebrow}</Eyebrow>
      <div className="swap-head__row">
        <h1 className="swap-head__title">{title}</h1>
        {aside}
      </div>
      {lead && <p className="swap-head__lead">{lead}</p>}
      {children}
    </header>
  );
}
