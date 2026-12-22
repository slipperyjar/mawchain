/**
 * `/brand` (P16 §1, MAW 03 §11): the brand kit from `brand/` (P07): the mark and its ripple, the
 * wordmark, app icons, colours, type and downloads.
 */
import { BRAND } from '@degen/config';
import {
  CoinIcon,
  Eyebrow,
  GlassBackdrop,
  GlassCard,
  INSIGNIA,
  Insignia,
  Lockup,
  MAW_COLORS,
  Mark,
  MawRipple,
  SectionHead,
  Wordmark,
  type InsigniaApp,
} from '@degen/ui';
import { Download } from 'lucide-react';
import { HubShell } from '../shell/HubShell.tsx';

type BrandColor = keyof typeof MAW_COLORS;

/** Brand colours with their role; the chip class maps each to its CSS token (no raw colours). */
export const SWATCHES: Array<{ color: BrandColor; role: string }> = [
  { color: 'page', role: 'the page: cyan field' },
  { color: 'cyan', role: 'glass ribs' },
  { color: 'cyan-hi', role: 'highlights, light' },
  { color: 'cyan-deep', role: 'drawings, depth' },
  { color: 'ink', role: 'type, the mark, buttons' },
  { color: 'ink-dim', role: 'secondary text' },
  { color: 'ice', role: 'frosted glass fill' },
  { color: 'white', role: 'the light, ripple rings' },
];

export const FILES: Array<{ href: string; label: string; note: string }> = [
  { href: '/brand-kit/lockup.svg', label: 'lockup.svg', note: 'mark and wordmark' },
  { href: '/brand-kit/mark.svg', label: 'mark.svg', note: 'the mark in ink' },
  { href: '/brand-kit/mark-tile.svg', label: 'mark-tile.svg', note: 'the mark on cyan' },
  { href: '/brand-kit/mark-ripple.svg', label: 'mark-ripple.svg', note: 'the mark in its ripple' },
  { href: '/brand-kit/wordmark.svg', label: 'wordmark.svg', note: 'Geist outlines' },
  { href: '/brand-kit/coin.svg', label: 'coin.svg', note: 'native coin glyph' },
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
        <GlassBackdrop variant="page" />
        <Eyebrow>Brand kit</Eyebrow>
        <h1 className="hub-page__title">{BRAND.name} brand kit</h1>
        <p className="hub-page__lede">
          Fluted blue glass, white light and one ink mark. Use the files as they are: do not
          recolour, stretch or add effects to them.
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
        <SectionHead id="marks-title" index="01" mark="Marks" title="The mark" />
        <div className="hub-brand__marks">
          <GlassCard
            className="hub-brand__tile hub-brand__tile--ripple"
            aria-label="Mark in its ripple"
          >
            <span className="hub-brand__ripple" aria-hidden>
              <MawRipple rings={12} start={12} step={20} width={2} from={0.85} to={0.1} box={340} />
            </span>
          </GlassCard>
          <GlassCard className="hub-brand__tile hub-brand__tile--wide" aria-label="Lockup">
            <Lockup height={40} />
          </GlassCard>
          <GlassCard className="hub-brand__tile" aria-label="Mark">
            <Mark size={56} />
          </GlassCard>
          <GlassCard className="hub-brand__tile" aria-label="Wordmark">
            <Wordmark height={32} />
          </GlassCard>
          <GlassCard className="hub-brand__tile" aria-label="Coin glyph">
            <CoinIcon size={48} />
          </GlassCard>
        </div>
        <p className="hub-muted">
          Two overlapping triangles in ink. The ripple rings follow its outline and fade into the
          cyan; keep clear space of half the mark around it.
        </p>
      </section>

      <section className="hub-page__block" aria-labelledby="icons-title">
        <SectionHead id="icons-title" index="02" mark="App icons" title="One icon per app" />
        <p className="hub-muted">
          Line glyphs on a 24 px grid, 1.5 px round stroke, one accent dot.
        </p>
        <ul className="hub-brand__icons">
          {APPS.map((app) => (
            <li key={app}>
              <a href={`/brand-kit/insignia/${app}.svg`} download className="hub-brand__icon">
                <span className="hub-brand__glyph">
                  <Insignia app={app} size={28} title={null} />
                </span>
                <span className="hub-brand__iconname">{INSIGNIA[app].label}</span>
                <span className="hub-brand__iconnote">{INSIGNIA[app].depicts}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="hub-page__block" aria-labelledby="color-title">
        <SectionHead id="color-title" index="03" mark="Colour" title="Cyan, ink and light" />
        <ul className="hub-brand__swatches">
          {SWATCHES.map((s) => (
            <li key={s.color} className="hub-swatch">
              <span className={`hub-swatch__chip hub-chip--${s.color}`} aria-hidden />
              <span className="hub-swatch__name">{s.color}</span>
              <span className="hub-swatch__hex">{MAW_COLORS[s.color]}</span>
              <span className="hub-swatch__role">{s.role}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="hub-page__block" aria-labelledby="type-title">
        <SectionHead id="type-title" index="04" mark="Type" title="Geist and Geist Mono" />
        <dl className="hub-brand__type">
          <div>
            <dt>Display · Geist 600</dt>
            <dd className="hub-brand__display">One network, every app</dd>
          </div>
          <div>
            <dt>Interface · Geist 400 and 500</dt>
            <dd className="hub-brand__ui">Launch a coin. Swap. Claim a name.</dd>
          </div>
          <div>
            <dt>Numbers · Geist Mono</dt>
            <dd className="hub-brand__mono">0.0₅4231 · maw1qx8k…k9p4</dd>
          </div>
        </dl>
      </section>

      <section className="hub-page__block" aria-labelledby="files-title">
        <SectionHead id="files-title" index="05" mark="Files" title="Download" />
        <ul className="hub-brand__files">
          {FILES.map((f) => (
            <li key={f.href}>
              <a href={f.href} download>
                {f.label}
              </a>
              <span className="hub-brand__filenote">{f.note}</span>
            </li>
          ))}
        </ul>
        <p className="hub-muted">
          Geist and Geist Mono are under the SIL Open Font License; see{' '}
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
