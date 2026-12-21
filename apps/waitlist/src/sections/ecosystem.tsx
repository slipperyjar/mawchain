/**
 * Sections of /ecosystem/: the app wall, product cards per group and the loop of one coin through
 * the apps. Hosts are shown as text, never linked, until the apps go live.
 */
import { Badge, Eyebrow, Insignia, cn } from '@degen/ui';
import type { CSSProperties } from 'react';
import {
  GROUP_LABEL,
  LOOP,
  PHASE_SHORT,
  PRODUCT_GROUPS,
  PRODUCTS,
  type Product,
} from '../content/products.ts';

/** Every app icon, settling onto the hero one by one. */
export function AppWall() {
  return (
    <ul className="wl-patchwall" aria-label="Apps">
      {PRODUCTS.map((p, i) => (
        <li key={p.app} className="wl-patchwall__item" style={{ '--i': i } as CSSProperties}>
          <span className="dg-patch wl-patchwall__patch">
            <Insignia app={p.app} size={28} title={null} live={p.phase === 'α'} />
          </span>
          <span className="dg-mark wl-patchwall__label">
            {p.name.split(' ').slice(1).join(' ')}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ProductCard({ p, i }: { p: Product; i: number }) {
  return (
    <article
      className="wl-product"
      data-reveal
      style={{ '--d': `${(i % 2) * 80}ms` } as CSSProperties}
      aria-labelledby={`p-${p.app}`}
    >
      <header className="wl-product__head">
        <span className="dg-patch wl-product__patch">
          <Insignia app={p.app} size={32} title={null} live={p.phase === 'α'} />
        </span>
        <div className="wl-product__id">
          <h3 id={`p-${p.app}`} className="wl-product__name">
            {p.name}
          </h3>
          <span className="dg-mono wl-product__host">{p.host}</span>
        </div>
        <Badge
          tone={p.phase === 'α' ? 'chem' : 'khaki'}
          title={`Ships in ${PHASE_SHORT[p.phase].toLowerCase()} of the roadmap`}
        >
          {p.phase === 'α' ? 'ALPHA' : 'BETA'}
        </Badge>
      </header>
      <p className="wl-product__line">{p.line}</p>
      <ul className="wl-product__facts">
        {p.facts.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      <p className="dg-mark wl-product__patchname">Ships in {PHASE_SHORT[p.phase].toLowerCase()}</p>
    </article>
  );
}

export function ProductGroups() {
  return (
    <>
      {PRODUCT_GROUPS.map((g, gi) => {
        const items = PRODUCTS.filter((p) => p.group === g);
        return (
          <section key={g} className="wl-section wl-group" aria-labelledby={`g-${g}`}>
            <div className="wl-group__side" data-reveal>
              <Eyebrow index={String(gi + 2).padStart(2, '0')}>Apps</Eyebrow>
              <h2 id={`g-${g}`} className="wl-h2">
                {GROUP_LABEL[g]}
              </h2>
              <span className="dg-mono wl-group__count">
                {String(items.length).padStart(2, '0')} apps
              </span>
            </div>
            <div className={cn('wl-group__items', items.length === 1 && 'wl-group__items--one')}>
              {items.map((p, i) => (
                <ProductCard key={p.app} p={p} i={i} />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

/** One coin through the apps: a light packet runs along the wire between app icons. */
export function CoinLoop() {
  return (
    <ol className="wl-loop" aria-label="One coin through the apps">
      {LOOP.map((l, i) => {
        const p = PRODUCTS.find((x) => x.app === l.app);
        return (
          <li
            key={l.app}
            className="wl-loop__step"
            data-reveal
            style={{ '--d': `${i * 80}ms`, '--i': i } as CSSProperties}
          >
            <span className="dg-patch wl-loop__patch">
              <Insignia app={l.app} size={24} title={null} />
            </span>
            <span className="wl-loop__verb">{l.verb}</span>
            <span className="dg-mark">{p?.name ?? l.app}</span>
          </li>
        );
      })}
      <li className="wl-loop__wire" aria-hidden>
        <span className="wl-loop__packet" />
      </li>
    </ol>
  );
}

export const SHARED = [
  { k: 'One wallet', t: 'The same wallet signs in everywhere. No sign-ups, no per-app accounts.' },
  {
    k: 'One source',
    t: 'Charts, holders and history come from one indexer, so the numbers match.',
  },
  { k: 'One design', t: 'Learn one app and you know the controls of all of them.' },
  { k: 'One SDK', t: 'Builders reach the chain through the same open SDK the apps use.' },
];
