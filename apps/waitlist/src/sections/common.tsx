/**
 * Building blocks shared by every page of the MAW site (03 §4, §11): the display title, the page
 * hero, the section head and the closing call to the waitlist. Heroes and bands sit on a
 * `Backdrop`: a halftone field that prints the active look, the fluted glass as white dots on cyan
 * (glass) or the ink reel's picture on sky paper (ink) (03 §11.5).
 */
import { Eyebrow, MawRipple } from '@degen/ui';
import { ArrowRight } from 'lucide-react';
import { useRef, type CSSProperties, type ReactNode, type Ref } from 'react';
import type { HalftoneScene } from '../lib/halftone.ts';
import { Backdrop } from './halftone.tsx';

export { Backdrop };

/**
 * Display title. The visible copy is split into words that rise in one after another; screen
 * readers and crawlers get the plain text once.
 */
export function Title({
  text,
  id,
  size = 'hero',
  ref,
}: {
  text: string;
  id: string;
  size?: 'hero' | 'page';
  ref?: Ref<HTMLHeadingElement>;
}) {
  return (
    <h1 ref={ref} id={id} className={`wl-title wl-title--${size}`}>
      <span className="dg-sr-only">{text}</span>
      <span aria-hidden className="wl-title__vis">
        {text.split(' ').map((word, i) => (
          <span
            key={`${word}-${i}`}
            className="wl-title__word"
            style={{ '--i': i } as CSSProperties}
          >
            {word}
          </span>
        ))}
      </span>
    </h1>
  );
}

/** The brand ripple placed as a page emblem: ink mark, white rings fading into the cyan. */
export function Emblem({ className }: { className?: string }) {
  return (
    <span className={`wl-emblem ${className ?? ''}`} aria-hidden>
      <MawRipple
        className="wl-emblem__ripple"
        rings={12}
        start={12}
        step={20}
        width={2}
        from={0.85}
        to={0.1}
        box={340}
      />
    </span>
  );
}

export function PageHero({
  eyebrow,
  title,
  lead,
  art,
  scene = 'clouds',
  seed = 0,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  art?: ReactNode;
  /** the picture of the halftone in the ink look (glass always prints the fluted glass) */
  scene?: HalftoneScene;
  seed?: number;
}) {
  const keep = useRef<HTMLDivElement>(null);
  return (
    <section className="wl-phero" aria-labelledby="page-title">
      <Backdrop variant="page" scene={scene} seed={seed} horizon={0.62} keepRef={keep} />
      <Emblem className="wl-phero__emblem" />
      <div ref={keep} className="wl-phero__inner">
        <Eyebrow>{eyebrow}</Eyebrow>
        <Title id="page-title" text={title} size="page" />
        <p className="wl-phero__lead">{lead}</p>
      </div>
      {art && <div className="wl-phero__art">{art}</div>}
    </section>
  );
}

export function SectionHead({
  index,
  mark,
  title,
  id,
  sub,
}: {
  index?: string;
  mark: string;
  title: string;
  id: string;
  sub?: ReactNode;
}) {
  return (
    <div className="wl-section__head" data-reveal>
      <Eyebrow index={index}>{mark}</Eyebrow>
      <h2 id={id} className="wl-h2">
        {title}
      </h2>
      {sub && <p className="wl-section__sub">{sub}</p>}
    </div>
  );
}

/** The primary call: a pill to the waitlist page. */
export function JoinButton({ size = 'lg' }: { size?: 'sm' | 'lg' }) {
  return (
    <a
      className={`dg-btn dg-btn--primary dg-btn--${size} dg-btn--filled wl-join`}
      href="/waitlist/"
    >
      <span className="dg-btn__content">
        <span className="dg-btn__label">Join the waitlist</span>
        <span className="dg-btn__icon">
          <ArrowRight size={size === 'lg' ? 18 : 15} strokeWidth={1.75} aria-hidden />
        </span>
      </span>
    </a>
  );
}

/** Closing call to the waitlist on every long page. */
export function JoinBand({ line, seed = 7 }: { line: string; seed?: number }) {
  const keep = useRef<HTMLParagraphElement>(null);
  return (
    <section className="wl-band" aria-label="Join the waitlist">
      <Backdrop variant="band" scene="smoke" seed={seed} keepRef={keep} />
      <div className="wl-band__inner" data-reveal>
        <p ref={keep} className="wl-band__line">
          {line}
        </p>
        <JoinButton />
      </div>
    </section>
  );
}
