/** `/brand` (P16 §1): the brand kit from `brand/` (P07) — marks, insignia, colours, fonts, downloads. */
import { BRAND } from '@degen/config';
import {
  COLORS,
  CoinIcon,
  INSIGNIA,
  Insignia,
  Lockup,
  Mark,
  NotchedCard,
  StencilLabel,
  Wordmark,
  type InsigniaApp,
} from '@degen/ui';
import { Download } from 'lucide-react';
import { HubShell } from '../shell/HubShell.tsx';

const SWATCHES: Array<{ token: keyof typeof COLORS; role: string }> = [
  { token: 'mud-950', role: 'page' },
  { token: 'mud-900', role: 'surface' },
  { token: 'mud-850', role: 'raised' },
  { token: 'olive', role: 'crate, patches' },
  { token: 'khaki', role: 'secondary icons' },
  { token: 'bone', role: 'text' },
  { token: 'bone-dim', role: 'secondary text' },
  { token: 'chem', role: 'the only accent' },
  { token: 'up', role: 'buy, rise' },
  { token: 'down', role: 'sell, fall' },
  { token: 'wait', role: 'pending' },
];

const FILES: Array<{ href: string; label: string; note: string }> = [
  { href: '/brand-kit/lockup.svg', label: 'lockup.svg', note: 'mark + wordmark' },
  { href: '/brand-kit/mark.svg', label: 'mark.svg', note: 'trench chevron' },
  { href: '/brand-kit/mark-tile.svg', label: 'mark-tile.svg', note: 'mark on mud tile' },
  { href: '/brand-kit/wordmark.svg', label: 'wordmark.svg', note: 'stencil outlines' },
  { href: '/brand-kit/coin.svg', label: 'coin.svg', note: 'DEGEN coin glyph' },
  { href: '/brand-kit/export/icon-512.png', label: 'icon-512.png', note: 'app icon' },
  { href: '/brand-kit/export/x-avatar.png', label: 'x-avatar.png', note: '400 × 400' },
  { href: '/brand-kit/export/x-header.png', label: 'x-header.png', note: '1500 × 500 @2x' },
  { href: '/brand-kit/export/og-default.png', label: 'og-default.png', note: '1200 × 630' },
];

const APPS = Object.keys(INSIGNIA) as InsigniaApp[];

function BrandContent() {
  return (
    <div className="hub-page">
      <header className="hub-page__head">
        <StencilLabel>BRAND KIT</StencilLabel>
        <h1 className="hub-page__title">{BRAND.name} brand kit</h1>
        <p className="hub-section__lede">
          Trench Ops: muddy olive, bone stencil markings, one blue chemlight. Use the files as they
          are; do not recolour or stretch them.
        </p>
        <a
          className="dg-btn dg-btn--primary dg-btn--md dg-btn--filled"
          href="/brand-kit.zip"
          download
        >
          <span className="dg-btn__content">
            <span className="dg-btn__icon">
              <Download size={16} strokeWidth={1.5} aria-hidden />
            </span>
            <span className="dg-btn__label">Download kit (.zip)</span>
          </span>
        </a>
      </header>

      <section className="hub-page__block" aria-labelledby="marks-title">
        <h2 id="marks-title" className="hub-section__title hub-section__title--sm">
          Marks
        </h2>
        <div className="hub-brand__marks">
          <NotchedCard marking="LOCKUP" className="hub-brand__tile hub-brand__tile--wide">
            <Lockup height={40} />
          </NotchedCard>
          <NotchedCard marking="MARK" className="hub-brand__tile">
            <Mark size={56} />
          </NotchedCard>
          <NotchedCard marking="WORDMARK" className="hub-brand__tile">
            <Wordmark height={32} />
          </NotchedCard>
          <NotchedCard marking="COIN" className="hub-brand__tile">
            <CoinIcon size={48} />
          </NotchedCard>
        </div>
      </section>

      <section className="hub-page__block" aria-labelledby="insignia-title">
        <h2 id="insignia-title" className="hub-section__title hub-section__title--sm">
          App insignia
        </h2>
        <p className="hub-muted">
          Hand-drawn on a 24 px grid, 1.5 px stroke, one chem dot of life.
        </p>
        <ul className="hub-brand__insignia">
          {APPS.map((app) => (
            <li key={app}>
              <a href={`/brand-kit/insignia/${app}.svg`} download className="hub-brand__patch">
                <span className="dg-patch">
                  <Insignia app={app} size={32} title={null} />
                </span>
                <span className="hub-brand__patchname">{INSIGNIA[app].label}</span>
                <span className="dg-mark">{INSIGNIA[app].depicts}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="hub-page__block" aria-labelledby="color-title">
        <h2 id="color-title" className="hub-section__title hub-section__title--sm">
          Colour
        </h2>
        <ul className="hub-brand__swatches">
          {SWATCHES.map((s) => (
            <li key={s.token} className="hub-swatch">
              <span className={`hub-swatch__chip hub-chip--${s.token}`} aria-hidden />
              <span className="hub-swatch__name dg-mono">--{s.token}</span>
              <span className="dg-mono hub-swatch__hex">{COLORS[s.token]}</span>
              <span className="dg-mark">{s.role}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="hub-page__block" aria-labelledby="type-title">
        <h2 id="type-title" className="hub-section__title hub-section__title--sm">
          Type
        </h2>
        <dl className="hub-brand__type">
          <div>
            <dt className="dg-mark">Display · Saira Stencil One</dt>
            <dd className="hub-brand__display">HOLD THE LINE</dd>
          </div>
          <div>
            <dt className="dg-mark">UI · Barlow Semi Condensed</dt>
            <dd className="hub-brand__ui">Deploy coin. Swap. Claim name.</dd>
          </div>
          <div>
            <dt className="dg-mark">Mono · Chivo Mono</dt>
            <dd className="dg-mono">0.0₅4231 · maw1qx8k…k9p4</dd>
          </div>
        </dl>
      </section>

      <section className="hub-page__block" aria-labelledby="files-title">
        <h2 id="files-title" className="hub-section__title hub-section__title--sm">
          Files
        </h2>
        <ul className="hub-brand__files">
          {FILES.map((f) => (
            <li key={f.href}>
              <a href={f.href} download>
                <span className="dg-mono">{f.label}</span>
              </a>
              <span className="dg-mark">{f.note}</span>
            </li>
          ))}
        </ul>
        <p className="hub-muted">
          Fonts are under the SIL Open Font License; see{' '}
          <a href="/brand-kit/LICENSES.txt">LICENSES.txt</a> in the kit.
        </p>
      </section>
    </div>
  );
}

export function Brand() {
  return (
    <HubShell page="brand">
      <BrandContent />
    </HubShell>
  );
}
