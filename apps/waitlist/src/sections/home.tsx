/**
 * Sections of the home page: the ripple hero, the manifesto that lights up word by word on
 * scroll, the two pillars of the chain, the app marquee and the roadmap teaser. The waitlist itself
 * lives on /waitlist/. Drawings are diagrams, not data: nothing here imitates a live feed (03 §10).
 */
import { BRAND } from '@degen/config';
import { Eyebrow, Insignia, LiveDot, Mark, cn } from '@degen/ui';
import { ArrowRight } from 'lucide-react';
import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { PREFIX } from '../content/chain.ts';
import { PHASES, teaserPhases } from '../content/plan.ts';
import { PRODUCTS } from '../content/products.ts';
import { useScrollProgress } from '../lib/reveal.ts';
import { TAGLINE } from '../meta.ts';
import { AddressAnatomy, BlockConveyor } from './chain.tsx';
import { Backdrop, JoinButton, SectionHead, Title } from './common.tsx';

// ---------------------------------------------------------------------------------------------
// Ripple field: one ring leaves the mark every second, the way a block lands every second.
// Mouse movement leaves faint rings, a tap or click a strong one. Canvas 2D, paused off screen
// and in background tabs; a still set of rings under prefers-reduced-motion.

interface Ring {
  x: number;
  y: number;
  t0: number;
  /** strength 0…1: opacity at birth */
  s: number;
  /** radius at birth, px */
  r0: number;
}

const RING_LIFE_MS = 5600;
const RING_SPEED = 0.1; // px per ms
const BLOCK_MS = 1000;
const MAX_RINGS = 48;

export function RippleField({ originRef }: { originRef: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const host = cv?.parentElement;
    const ctx = cv?.getContext('2d');
    if (!cv || !host || !ctx) return;
    const css = getComputedStyle(cv);
    const light = css.getPropertyValue('--ring-light').trim();
    const shade = css.getPropertyValue('--ring-shade').trim();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rings: Ring[] = [];
    let w = 0;
    let h = 0;
    let ox = 0;
    let oy = 0;

    const place = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width;
      h = r.height;
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const o = originRef.current?.getBoundingClientRect();
      ox = o ? o.left + o.width / 2 - r.left : w / 2;
      oy = o ? o.top + o.height / 2 - r.top : h / 2;
    };

    // A white hairline with a faint ink line just inside it: light caught on a ripple's crest.
    const ring = (x: number, y: number, radius: number, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = light;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.22;
      ctx.strokeStyle = shade;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, radius - 3), 0, Math.PI * 2);
      ctx.stroke();
    };

    const still = () => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 1; i <= 9; i++) ring(ox, oy, 36 + i * 52, 0.55 * (1 - i / 10));
      ctx.globalAlpha = 1;
    };

    const ro = new ResizeObserver(() => {
      place();
      if (reduce) still();
    });
    ro.observe(cv);
    place();
    if (reduce) {
      still();
      return () => ro.disconnect();
    }

    const push = (x: number, y: number, s: number, r0: number) => {
      rings.push({ x, y, t0: performance.now(), s, r0 });
      if (rings.length > MAX_RINGS) rings.shift();
    };

    let raf = 0;
    let visible = true;
    let lastBlock = -BLOCK_MS;
    let last = { x: -1e4, y: -1e4, t: 0 };

    const frame = (t: number) => {
      raf = 0;
      if (t - lastBlock >= BLOCK_MS) {
        lastBlock = t;
        push(ox, oy, 1, 34);
      }
      ctx.clearRect(0, 0, w, h);
      for (let i = rings.length - 1; i >= 0; i--) {
        const g = rings[i];
        if (!g) continue;
        const age = t - g.t0;
        if (age > RING_LIFE_MS) {
          rings.splice(i, 1);
          continue;
        }
        const k = Math.max(0, age) / RING_LIFE_MS;
        ring(g.x, g.y, g.r0 + Math.max(0, age) * RING_SPEED, g.s * 0.8 * (1 - k) ** 1.5);
      }
      ctx.globalAlpha = 1;
      if (visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    const local = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const p = local(e);
      const now = performance.now();
      if (now - last.t < 90 || Math.hypot(p.x - last.x, p.y - last.y) < 56) return;
      last = { ...p, t: now };
      push(p.x, p.y, 0.34, 4);
    };
    const onDown = (e: PointerEvent) => {
      const p = local(e);
      push(p.x, p.y, 0.95, 6);
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    const io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) start();
      else stop();
    });
    io.observe(cv);
    host.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    start();
    return () => {
      stop();
      io.disconnect();
      ro.disconnect();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerdown', onDown);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [originRef]);

  return <canvas ref={ref} className="wl-ripples" aria-hidden />;
}

// ---------------------------------------------------------------------------------------------
// Hero

export function HomeHero() {
  const origin = useRef<HTMLSpanElement>(null);
  const keep = useRef<HTMLDivElement>(null);
  return (
    <section className="wl-home" aria-labelledby="hero-title">
      <Backdrop scene="clouds" seed={7} horizon={0.3} originRef={origin} keepRef={keep} pulse />
      <RippleField originRef={origin} />
      <div ref={keep} className="wl-home__inner">
        <span ref={origin} className="wl-home__lens" data-keep aria-hidden>
          <Mark size={46} title={null} />
        </span>
        <Eyebrow className="wl-home__eyebrow">Layer-1 chain · Waitlist open</Eyebrow>
        <Title id="hero-title" text={BRAND.name} />
        <p className="wl-home__sub">{TAGLINE}</p>
        <div className="wl-home__ctas">
          <JoinButton />
          <a className="dg-btn dg-btn--secondary dg-btn--lg wl-home__alt" href="/chain/">
            <span className="dg-btn__content">
              <span className="dg-btn__label">How it works</span>
            </span>
          </a>
        </div>
      </div>
      <p className="dg-mark wl-home__cap">Each ring is a block · one a second</p>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Manifesto: dim words light up one by one as the paragraph crosses the screen.

const MANIFESTO = [
  'Coins here are not contracts.',
  'They live in the chain itself, under one set of rules.',
  'Launch, trade and hold them from one wallet.',
  'Every trade is final in about a second.',
].join(' ');

export function Manifesto() {
  const ref = useRef<HTMLElement>(null);
  useScrollProgress(ref);
  const words = MANIFESTO.split(' ');
  return (
    <section ref={ref} className="wl-manifesto" aria-label={`About ${BRAND.name}`}>
      <p className="wl-manifesto__text">
        <span className="dg-sr-only">{MANIFESTO}</span>
        <span aria-hidden>
          {words.map((word, i) => (
            <span
              key={`${word}-${i}`}
              className="wl-manifesto__word"
              style={{ '--w': (i / words.length).toFixed(3) } as CSSProperties}
            >
              {word}{' '}
            </span>
          ))}
        </span>
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// The rules every launched coin follows (01-chain-spec §8 defaults; the numbers are TUNE).

const RULES = [
  {
    k: 'No mint key',
    t: 'A launched coin has no mint key and no admin. Nobody can print more or rename it.',
  },
  {
    k: 'Dev buy capped',
    t: 'At launch the creator can buy at most 10% of the curve. The chain refuses more.',
  },
  {
    k: 'Liquidity burned',
    t: 'When the curve sells out, a pool opens in the same block. Its LP is burned for good.',
  },
  {
    k: 'Trending is not for sale',
    t: 'A paid boost buys a place in the boosted row, never in trending.',
  },
];

export function Rules() {
  return (
    <section className="wl-section" aria-labelledby="rules-title">
      <SectionHead
        index="01"
        mark="The rules"
        id="rules-title"
        title="Rules, not promises"
        sub="Written into the chain, the same for every coin. Nobody can switch them off for one launch."
      />
      <dl className="wl-shared">
        {RULES.map((r, i) => (
          <div
            key={r.k}
            className="wl-shared__item"
            data-reveal
            style={{ '--d': `${i * 70}ms` } as CSSProperties}
          >
            <dt className="wl-h3">{r.k}</dt>
            <dd>{r.t}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// The two pillars: speed and the address.

function MoreLink({ href, children }: { href: string; children: string }) {
  return (
    <a className="wl-more" href={href}>
      <span>{children}</span>
      <ArrowRight size={18} strokeWidth={1.5} aria-hidden />
    </a>
  );
}

export function Pillars() {
  return (
    <section className="wl-section wl-pillars" aria-labelledby="pillars-title">
      <SectionHead index="02" mark="The chain" id="pillars-title" title="Fast, final, yours" />
      <div className="wl-pillar">
        <div className="wl-pillar__copy" data-reveal>
          <span className="wl-pillar__big">≈ 1 s</span>
          <h3 className="wl-h3">Final in about a second</h3>
          <p>
            A block lands every second and is final the moment it commits. When you see the fill, it
            is done: no confirmations to wait for, nothing to roll back.
          </p>
        </div>
        <div className="wl-pillar__art" data-reveal style={{ '--d': '90ms' } as CSSProperties}>
          <BlockConveyor />
        </div>
      </div>
      <div className="wl-pillar wl-pillar--flip">
        <div className="wl-pillar__copy" data-reveal>
          <span className="wl-pillar__big dg-mono">{PREFIX}</span>
          <h3 className="wl-h3">An address you can check</h3>
          <p>
            Every account starts with {PREFIX} and also reads as 22 emoji, easy to compare at a
            glance. A checksum stops a typo before anything is sent.
          </p>
        </div>
        <div className="wl-pillar__art">
          <AddressAnatomy />
        </div>
      </div>
      <MoreLink href="/chain/">How the chain works</MoreLink>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Apps: two rows of app chips drifting in opposite directions.

export function AppMarquee() {
  const half = Math.ceil(PRODUCTS.length / 2);
  const rows = [PRODUCTS.slice(0, half), PRODUCTS.slice(half)];
  return (
    <section className="wl-section wl-apps" aria-labelledby="apps-title">
      <SectionHead
        index="03"
        mark="Ecosystem"
        id="apps-title"
        title="Every app, one wallet"
        sub={`${PRODUCTS.length} apps that share one wallet: launch, trade, track and bridge without a new account.`}
      />
      <ul className="dg-sr-only">
        {PRODUCTS.map((p) => (
          <li key={p.app}>
            {p.name}: {p.line}
          </li>
        ))}
      </ul>
      <div className="wl-marquee" aria-hidden>
        {rows.map((row, r) => (
          <div key={r} className={cn('wl-marquee__row', r === 1 && 'wl-marquee__row--rev')}>
            <div className="wl-marquee__track">
              {[0, 1].map((copy) =>
                row.map((p) => (
                  <span
                    key={`${copy}-${p.app}`}
                    className={cn('wl-chip', copy === 1 && 'wl-chip--dup')}
                  >
                    <span className="dg-patch wl-chip__patch">
                      <Insignia app={p.app} size={22} title={null} live={p.phase === 'α'} />
                    </span>
                    <span className="wl-chip__copy">
                      <span className="wl-chip__name">{p.name}</span>
                      <span className="wl-chip__line">{p.line}</span>
                    </span>
                  </span>
                )),
              )}
            </div>
          </div>
        ))}
      </div>
      <MoreLink href="/ecosystem/">See every app</MoreLink>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Roadmap teaser: the last finished phase, the current one and the next two on one rail.

export function RoadmapTeaser() {
  return (
    <section className="wl-section" aria-labelledby="road-title">
      <SectionHead index="04" mark="Roadmap" id="road-title" title="Where we are" />
      <ol className="wl-track">
        {teaserPhases().map((p, i) => (
          <li
            key={p.code}
            className={cn('wl-track__step', `wl-track__step--${p.state}`)}
            data-reveal
            style={{ '--d': `${i * 90}ms` } as CSSProperties}
            aria-current={p.state === 'now' ? 'step' : undefined}
          >
            <span className="wl-track__dot" aria-hidden />
            <span className="dg-mark wl-track__code">
              {p.code}
              {p.state === 'now' && (
                <span className="wl-track__now">
                  <LiveDot status="live" size="sm" />
                  Now
                </span>
              )}
              {p.state === 'done' && <span className="wl-track__done">Done</span>}
            </span>
            <h3 className="wl-track__title">{p.title}</h3>
            <p className="wl-track__gate">{p.gate}</p>
          </li>
        ))}
      </ol>
      <MoreLink href="/roadmap/">{`All ${PHASES.length} phases`}</MoreLink>
    </section>
  );
}
