/**
 * The look switch in the top bar of every page: Glass / Ink, to compare the two looks live
 * (03 §11.5). The new look spreads from the switch in a circle where the browser has
 * view transitions, and snaps everywhere else or under reduced motion.
 */
import { SegmentedControl } from '@degen/ui';
import { useEffect, useRef, useState } from 'react';
import { setLook, useLook, type Look } from '../lib/look.ts';

const OPTIONS: Array<{ value: Look; label: string }> = [
  { value: 'glass', label: 'Glass' },
  { value: 'ink', label: 'Ink' },
];

type TransitionDoc = Document & {
  startViewTransition?: (update: () => Promise<void> | void) => { ready: Promise<void> };
};

const nextFrame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));

/** Switches the look; with view transitions, the new look opens as a circle from (x, y). */
export function switchLook(next: Look, x: number, y: number): void {
  const doc = document as TransitionDoc;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof doc.startViewTransition !== 'function' || reduce) {
    setLook(next);
    return;
  }
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const t = doc.startViewTransition(async () => {
    setLook(next);
    await nextFrame();
  });
  t.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        {
          duration: 720,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => {
      // the transition was skipped: the look is already switched
    });
}

export function LookSwitch() {
  const look = useLook();
  const ref = useRef<HTMLDivElement>(null);
  // shown once hydrated, so the switch never shows the server's guess for a saved ink look
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const onChange = (next: Look) => {
    if (next === look) return;
    const r = ref.current
      ?.querySelector(`[role="radio"]:nth-child(${OPTIONS.findIndex((o) => o.value === next) + 1})`)
      ?.getBoundingClientRect();
    switchLook(
      next,
      r ? r.left + r.width / 2 : window.innerWidth / 2,
      r ? r.top + r.height / 2 : window.innerHeight / 2,
    );
  };

  return (
    <div ref={ref} className="wl-look" data-ready={ready ? '' : undefined}>
      <span className="wl-look__label" aria-hidden>
        Look
      </span>
      <SegmentedControl
        label="Site look"
        size="sm"
        options={OPTIONS}
        value={look}
        onChange={onChange}
      />
    </div>
  );
}
