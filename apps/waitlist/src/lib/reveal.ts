/**
 * Reveal-on-scroll without layout shift or invisible prerendered text:
 * - the prerendered HTML is fully visible (no motion attribute yet);
 * - after hydration, elements already in view are marked `.is-in` first, then
 *   `html[data-motion="on"]` hides the rest until they scroll in (styles/site.css);
 * - under `prefers-reduced-motion` nothing is hidden or animated.
 * CSS-only transitions with a stagger from `--d`; no inline scripts, CSP-friendly.
 */
import { useEffect } from 'react';

const SELECTOR = '[data-reveal]';

function inView(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.top < window.innerHeight && r.bottom > 0;
}

export function useReveal(): void {
  useEffect(() => {
    const html = document.documentElement;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const els = Array.from(document.querySelectorAll(SELECTOR));
    for (const el of els) if (inView(el)) el.classList.add('is-in');
    html.dataset.motion = 'on';
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
      },
      // a little below the fold, so a fast flick does not land on an empty screen
      { rootMargin: '0px 0px 15% 0px', threshold: 0 },
    );
    for (const el of els) if (!el.classList.contains('is-in')) io.observe(el);
    return () => {
      io.disconnect();
      delete html.dataset.motion;
    };
  }, []);
}

/**
 * 0…1 progress of an element through the viewport (0 when its top hits the bottom edge, 1 when its
 * bottom passes the top edge), written to the `--p` custom property on every animation frame
 * while visible. Drives scroll-linked drawings (block conveyor, coin curve) in CSS.
 */
export function useScrollProgress(ref: { current: HTMLElement | null }, enabled = true): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.style.setProperty('--p', '1');
      return;
    }
    let raf = 0;
    const write = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const total = r.height + window.innerHeight;
      const p = Math.min(1, Math.max(0, (window.innerHeight - r.top) / total));
      el.style.setProperty('--p', p.toFixed(4));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(write);
    };
    write();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
      el.style.removeProperty('--p');
    };
  }, [ref, enabled]);
}
