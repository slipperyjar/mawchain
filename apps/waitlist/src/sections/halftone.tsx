/**
 * The halftone backdrops of the ink look (03 §11.5) and the `Backdrop` every hero and band uses:
 * it carries both looks, the fluted glass and the halftone field, and CSS shows the one that
 * `<html data-look>` names, so a switch is instant and the prerendered page is right before React
 * runs. The field only draws while it is on screen, in the ink look and in a visible tab.
 */
import { GlassBackdrop, cn, type GlassBackdropVariant } from '@degen/ui';
import { useEffect, useRef, type RefObject } from 'react';
import {
  HalftoneRenderer,
  MAX_KEEPS,
  boxesInView,
  paletteOf,
  textBlocks,
  textBox,
  type HalftoneBox,
  type PageRect,
  type HalftoneOptions,
  type HalftoneRing,
} from '../lib/halftone.ts';
import { LOOK_EVENT, currentLook } from '../lib/look.ts';

const FRAME_MS = 33; // 30 fps is plenty for a drifting print
const BLOCK_MS = 1000; // one ring a second, the way a block lands every second
const RING_LIFE_MS = 5200;
const RING_SPEED = 0.11; // px per ms
const MAX_LIVE_RINGS = 8;

export interface HalftoneFieldProps extends HalftoneOptions {
  /** its centre is the whirlpool's throat and where the rings start */
  originRef?: RefObject<HTMLElement | null>;
  /** the dots shrink behind the text and buttons of this element, so they read */
  keepRef?: RefObject<HTMLElement | null>;
  /** 0…1, how far the dots shrink behind `keepRef` */
  keepStrength?: number;
  /** one ring of light a second from the origin; taps add rings and the mouse carries a light */
  pulse?: boolean;
  className?: string;
}

interface LiveRing {
  x: number;
  y: number;
  t0: number;
  s: number;
  r0: number;
}

export function HalftoneField({
  scene,
  seed = 0,
  horizon,
  fade,
  originRef,
  keepRef,
  keepStrength = 0.9,
  pulse = false,
  className,
}: HalftoneFieldProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const host = cv?.parentElement;
    if (!cv || !host) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now();
    const rings: LiveRing[] = [];
    let gl: HalftoneRenderer | null = null;
    let failed = false;
    let w = 0;
    let h = 0;
    let center: [number, number] = [0, 0];
    let keep: HalftoneBox | null = null;
    const light = { x: 0, y: 0, s: 0, target: 0, tx: 0, ty: 0, last: 0 };

    const ensure = (): HalftoneRenderer | null => {
      if (gl || failed) return gl;
      gl = HalftoneRenderer.create(cv, { scene, seed, horizon, fade });
      if (!gl) {
        failed = true;
        return null;
      }
      const pal = paletteOf(cv);
      if (pal) gl.setPalette(pal);
      return gl;
    };

    const place = () => {
      const r = cv.getBoundingClientRect();
      w = r.width;
      h = r.height;
      if (w < 1 || h < 1) return;
      ensure()?.resize(w, h, window.devicePixelRatio || 1);
      const o = originRef?.current?.getBoundingClientRect();
      center = o
        ? [o.left + o.width / 2 - r.left, o.top + o.height / 2 - r.top]
        : [w / 2, h * 0.45];
      keep = keepRef?.current ? textBox(keepRef.current, r) : null;
    };

    const render = (now: number) => {
      if (!gl || w < 1 || h < 1) return;
      const live: HalftoneRing[] = [];
      for (let i = rings.length - 1; i >= 0; i--) {
        const g = rings[i];
        if (!g) continue;
        const age = now - g.t0;
        if (age > RING_LIFE_MS) {
          rings.splice(i, 1);
          continue;
        }
        const k = Math.max(0, age) / RING_LIFE_MS;
        live.push([g.x, g.y, g.r0 + Math.max(0, age) * RING_SPEED, g.s * (1 - k) ** 1.6]);
      }
      light.s += (light.target - light.s) * 0.08;
      light.x += (light.tx - light.x) * 0.18;
      light.y += (light.ty - light.y) * 0.18;
      if (now - light.last > 1400) light.target = 0;
      gl.draw({
        time: reduce ? 0 : (now - t0) / 1000,
        center,
        keep,
        keepStrength,
        keepSoft: Math.min(140, Math.max(48, w * 0.08)),
        light: [light.x, light.y, light.s],
        rings: live,
      });
      if (!cv.hasAttribute('data-live')) cv.setAttribute('data-live', '');
    };

    let raf = 0;
    let visible = false;
    let lastDraw = -Infinity;
    let lastBlock = -Infinity;

    const frame = (now: number) => {
      raf = 0;
      if (pulse && now - lastBlock >= BLOCK_MS) {
        lastBlock = now;
        rings.push({ x: center[0], y: center[1], t0: now, s: 1, r0: 40 });
        if (rings.length > MAX_LIVE_RINGS) rings.shift();
      }
      if (now - lastDraw >= FRAME_MS) {
        lastDraw = now;
        render(now);
      }
      if (visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (reduce || failed) return;
      if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    /** One frame now: on resize, for a still page, and the moment the ink look switches on. */
    const paintNow = () => {
      place();
      render(performance.now());
    };

    const ro = new ResizeObserver(() => {
      if (currentLook() !== 'ink') return;
      paintNow();
    });
    ro.observe(cv);
    if (keepRef?.current) ro.observe(keepRef.current);

    // without IntersectionObserver (very old engines) the field counts as always on screen
    const io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            visible = entries.some((e) => e.isIntersecting);
            if (visible) {
              if (!gl) paintNow();
              start();
            } else stop();
          })
        : null;
    if (io) io.observe(cv);
    else {
      visible = true;
      if (currentLook() === 'ink') {
        paintNow();
        start();
      }
    }

    const onLook = () => {
      if (currentLook() === 'ink') {
        // a switch shows the print at once; only the first load fades it in
        cv.setAttribute('data-instant', '');
        paintNow();
      } else stop();
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    const local = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const p = local(e);
      if (light.s < 0.02) {
        light.x = p.x;
        light.y = p.y;
      }
      light.tx = p.x;
      light.ty = p.y;
      light.target = 1;
      light.last = performance.now();
    };
    const onLeave = () => {
      light.target = 0;
    };
    const onDown = (e: PointerEvent) => {
      const p = local(e);
      rings.push({ ...p, t0: performance.now(), s: 1.1, r0: 6 });
      if (rings.length > MAX_LIVE_RINGS) rings.shift();
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      stop();
      gl = null;
      cv.removeAttribute('data-live');
    };
    const onRestored = () => {
      paintNow();
      start();
    };

    window.addEventListener(LOOK_EVENT, onLook);
    document.addEventListener('visibilitychange', onVisibility);
    cv.addEventListener('webglcontextlost', onLost);
    cv.addEventListener('webglcontextrestored', onRestored);
    if (pulse && !reduce) {
      host.addEventListener('pointermove', onMove, { passive: true });
      host.addEventListener('pointerleave', onLeave, { passive: true });
      host.addEventListener('pointerdown', onDown, { passive: true });
    }
    // web fonts and the rising title move the text the dots shrink behind
    const refit = () => {
      if (currentLook() === 'ink') paintNow();
    };
    void document.fonts?.ready.then(refit);
    const settle = window.setTimeout(refit, 1400);

    return () => {
      stop();
      window.clearTimeout(settle);
      io?.disconnect();
      ro.disconnect();
      window.removeEventListener(LOOK_EVENT, onLook);
      document.removeEventListener('visibilitychange', onVisibility);
      cv.removeEventListener('webglcontextlost', onLost);
      cv.removeEventListener('webglcontextrestored', onRestored);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      host.removeEventListener('pointerdown', onDown);
      gl?.dispose();
      gl = null;
    };
  }, [scene, seed, horizon, fade, originRef, keepRef, keepStrength, pulse]);

  return <canvas ref={ref} className={cn('wl-ht', `wl-ht--${scene}`, className)} aria-hidden />;
}

/** The heroes and bands draw their own print; the page print keeps clear of their words. */
const OWN_PRINT = '.wl-home, .wl-phero, .wl-hero, .wl-band';

/**
 * The page print of the ink look: one halftone behind the whole page, fixed to the screen, as light as
 * the heroes, so the sections between them sit on the same print. Around every block of words that sits
 * right on it (a heading, a paragraph, a label) the dots shrink, as behind the hero copy, so the text reads;
 * cards and chips have surfaces of their own. It never moves on its own: scrolling slowly folds the smoke
 * (the picture follows the scroll position); a still page is a still picture.
 */
export function PageField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let gl: HalftoneRenderer | null = null;
    let failed = false;
    let raf = 0;
    let idle = 0;
    let words: PageRect[] | null = null;

    const ensure = (): HalftoneRenderer | null => {
      if (gl || failed) return gl;
      gl = HalftoneRenderer.create(cv, {
        scene: 'smoke',
        seed: 11,
        gain: 0.85,
        // finer smoke on a phone, so one dark fold never fills the whole screen
        unitScale: window.innerWidth < 768 ? 1 : 1.5,
      });
      if (!gl) {
        failed = true;
        return null;
      }
      const pal = paletteOf(cv);
      if (pal) gl.setPalette(pal);
      return gl;
    };
    const measure = () => {
      const roots = [...document.querySelectorAll('#main, .dg-footer')];
      words = textBlocks(roots, OWN_PRINT, [40, 28]);
    };

    const draw = () => {
      raf = 0;
      if (currentLook() !== 'ink' || document.hidden) return;
      const w = cv.clientWidth || window.innerWidth;
      const h = cv.clientHeight || window.innerHeight;
      const r = ensure();
      if (!r || w < 1 || h < 1) return;
      if (!words) measure();
      const soft = w < 768 ? 36 : 56;
      r.resize(w, h, window.devicePixelRatio || 1);
      r.draw({
        time: reduce ? 0 : window.scrollY / 160,
        center: [w / 2, h / 2],
        keep: null,
        boxes: boxesInView(words ?? [], window.scrollY, h, soft, MAX_KEEPS).map(
          ([x, y, hw, hh]) => [x - window.scrollX, y, hw + 14, hh + 10] as const,
        ),
        keepStrength: 0.9,
        keepSoft: soft,
        light: [0, 0, 0],
        rings: [],
      });
      if (!cv.hasAttribute('data-live')) cv.setAttribute('data-live', '');
    };
    const request = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    const remeasure = () => {
      words = null;
      request();
    };
    // the layout settles after reveals and lazy content: measure again once the scrolling stops
    const onScroll = () => {
      if (!reduce) request();
      window.clearTimeout(idle);
      idle = window.setTimeout(remeasure, 220);
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      gl = null;
      cv.removeAttribute('data-live');
    };
    const layout =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => remeasure());
    layout?.observe(document.body);

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', remeasure);
    window.addEventListener(LOOK_EVENT, remeasure);
    document.addEventListener('visibilitychange', request);
    cv.addEventListener('webglcontextlost', onLost);
    cv.addEventListener('webglcontextrestored', request);
    void document.fonts?.ready.then(remeasure);
    request();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(idle);
      layout?.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', remeasure);
      window.removeEventListener(LOOK_EVENT, remeasure);
      document.removeEventListener('visibilitychange', request);
      cv.removeEventListener('webglcontextlost', onLost);
      cv.removeEventListener('webglcontextrestored', request);
      gl?.dispose();
      gl = null;
    };
  }, []);

  return <canvas ref={ref} className="wl-field" aria-hidden />;
}

/**
 * The backdrop of a hero or band in both looks: fluted glass (glass) and a halftone field (ink).
 * The parent needs `position: relative; isolation: isolate`, as for `GlassBackdrop`.
 */
const FADES: Record<GlassBackdropVariant, readonly [number, number]> = {
  hero: [0, 0.3],
  page: [0, 0.22],
  band: [0.12, 0.12],
};

export function Backdrop({
  variant = 'hero',
  ...halftone
}: HalftoneFieldProps & { variant?: GlassBackdropVariant }) {
  return (
    <>
      <GlassBackdrop variant={variant} />
      <HalftoneField
        fade={FADES[variant]}
        {...halftone}
        className={cn(`wl-ht--${variant}`, halftone.className)}
      />
    </>
  );
}
