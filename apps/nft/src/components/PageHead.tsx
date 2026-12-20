/**
 * Page title block in the MAW look (03 §11.2): an eyebrow, a sentence-case display title with an
 * optional soft second part, one lead line and the page actions. Used by every Market page so the
 * titles share one rhythm.
 */
import { Eyebrow } from '@degen/ui';
import type { ReactNode } from 'react';

export function PageHead({
  eyebrow,
  index,
  title,
  soft,
  lead,
  actions,
  as: Tag = 'h1',
}: {
  eyebrow: string;
  index?: string;
  title: string;
  /** second part of the title in the lighter weight, e.g. "Launch a collection" + "in four steps" */
  soft?: string;
  lead?: ReactNode;
  actions?: ReactNode;
  as?: 'h1' | 'h2';
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="nft-head">
        <Eyebrow index={index}>{eyebrow}</Eyebrow>
        <Tag className="nft-title">
          {title}
          {soft && <span className="nft-title__soft"> {soft}</span>}
        </Tag>
        {lead && <p className="nft-lead">{lead}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
