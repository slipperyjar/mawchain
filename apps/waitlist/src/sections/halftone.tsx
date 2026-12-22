/**
 * The halftone backdrops of the site (03 §11.5) and the `Backdrop` every hero and band uses. One
 * canvas prints the picture of the active look: the fluted glass as white dots on cyan (glass) or
 * the ink reel's picture as cyan dots on sky paper (ink). A look switch reprints the same canvas.
 * The field only draws while it is on screen and in a visible tab; until its first frame, and
 * where WebGL is missing, a still dot screen in CSS stands in (site.css).
 */
import { cn, type GlassBackdropVariant } from '@degen/ui';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  HalftoneRenderer,
  paletteOf,
  printOf,
  textBox,
  type HalftoneOptions,
  type HalftoneRing,
  type HalftoneScene,
} from '../lib/halftone.ts';
import { LOOK_EVENT, currentLook, type Look } from '../lib/look.ts';

const FRAME_MS = 33; // 30 fps is plenty for a drifting print
const BLOCK_MS = 1000; // one ring a second, the way a block lands every second
const RING_LIFE_MS = 5200;
const RING_SPEED = 0.11; // px per ms
const MAX_LIVE_RINGS = 8;
/**
 * On glass the clearing behind text is gentler and reaches past the text over a wider edge: the
 * dots there shrink to specks instead of leaving a bare hole, so the print stays even (strength is
 * a share of the ink look's; soft and pad are multiples of its edge).
 */
const GLASS_KEEP = { strength: 0.8, soft: 1.2, pad: 0.25 };
/** On glass a ring of light grows the dots it crosses without merging them into a white band. */
const GLASS_RING = 0.5;

export interface HalftoneFieldProps extends HalftoneOptions {
  /** its centre is the whirlpool's throat (ink) and where the rings start */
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
    let printed: Look | null = null;
    let w = 0;
    let h = 0;
    let center: [number, number] = [0, 0];
    let keep: [number, number, number, number] | null = null;
    const light = { x: 0, y: 0, s: 0, target: 0, tx: 0, ty: 0, last: 0 };

    /** The renderer, set up for the look on the page now (a switch swaps picture and colours). */
    const ensure = (): HalftoneRenderer | null => {
      if (failed) return null;
      const look = currentLook();
      const print = printOf(look, { scene, seed, horizon, fade });
      const fresh = !gl;
      if (!gl) {
        gl = HalftoneRenderer.create(cv, print);
        if (!gl) {
          failed = true;
          return null;
        }
      }
      if (fresh || printed !== look) {
        if (!fresh) gl.setOptions(print);
        printed = look;
        const pal = paletteOf(cv);
        if (pal) gl.setPalette(pal);
      }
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
        const s = g.s * (1 - k) ** 1.6 * (printed === 'glass' ? GLASS_RING : 1);
        live.push([g.x, g.y, g.r0 + Math.max(0, age) * RING_SPEED, s]);
      }
      light.s += (light.target - light.s) * 0.08;
      light.x += (light.tx - light.x) * 0.18;
      light.y += (light.ty - light.y) * 0.18;
      if (now - light.last > 1400) light.target = 0;
      const soft = Math.min(140, Math.max(48, w * 0.08));
      const glass = printed === 'glass';
      const pad = glass ? soft * GLASS_KEEP.pad : 0;
      gl.draw({
        time: reduce ? 0 : (now - t0) / 1000,
        center,
        keep: keep && [keep[0], keep[1], keep[2] + pad, keep[3] + pad],
        keepStrength: glass ? keepStrength * GLASS_KEEP.strength : keepStrength,
        keepSoft: glass ? soft * GLASS_KEEP.soft : soft,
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

    const ro = new ResizeObserver(paintNow);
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
      paintNow();
      start();
    }

    const onLook = () => {
      // a switch shows the new print at once; only the first load fades it in
      cv.setAttribute('data-instant', '');
      paintNow();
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
    const refit = paintNow;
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

  return (
    <canvas
      ref={ref}
      className={cn('wl-ht', `wl-ht--${scene}`, className)}
      data-scene={scene}
      data-seed={seed}
      aria-hidden
    />
  );
}

/**
 * Glass under the sections: large marbled smoke in fine white dots on the reel's 45° screen. The
 * ribs stay in the heroes; under the sections a calm, soft picture reads better than lines.
 */
const GLASS_PAGE_PRINT: HalftoneOptions = {
  scene: 'smoke',
  seed: 11,
  gain: 0.8,
  cell: 7,
  unitScale: 2,
};

const PAGE_SCENES: readonly HalftoneScene[] = ['vortex', 'smoke', 'clouds'];

/**
 * Ink under the sections: the picture of the page's own hero (its scene and seed) at the hero's dot
 * size, so the top print runs on down the page; it is only softer (site.css: one cyan, lower
 * opacity). Clouds sit lower in the hero; here they fill the screen. Without a hero, smoke.
 */
function inkPagePrint(): HalftoneOptions {
  const top = document.querySelector<HTMLElement>('.wl-ht--hero, .wl-ht--page');
  const scene = PAGE_SCENES.find((s) => s === top?.dataset.scene) ?? 'smoke';
  const seed = Number(top?.dataset.seed);
  return {
    scene,
    seed: Number.isFinite(seed) ? seed : 0,
    horizon: scene === 'clouds' ? 0.2 : undefined,
    gain: 0.8,
  };
}

/**
 * The page print: one dim halftone behind the whole page, fixed to the screen, so the sections
 * between the heroes sit on the same print. It is calm on purpose: dim dots, calmer still behind
 * the reading column, and it never moves on its own. Scrolling slowly moves the picture (it
 * follows the scroll position); a still page is a still picture. A look switch reprints it.
 */
export function PageField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let gl: HalftoneRenderer | null = null;
    let failed = false;
    let printed: Look | null = null;
    let raf = 0;

    const printFor = (look: Look) => (look === 'ink' ? inkPagePrint() : GLASS_PAGE_PRINT);

    /** The renderer, with the picture and colours of the look on the page now. */
    const ensure = (): HalftoneRenderer | null => {
      if (failed) return null;
      const look = currentLook();
      const fresh = !gl;
      if (!gl) {
        gl = HalftoneRenderer.create(cv, printFor(look));
        if (!gl) {
          failed = true;
          return null;
        }
      } else if (printed !== look) {
        gl.setOptions(printFor(look));
      }
      if (fresh || printed !== look) {
        printed = look;
        const pal = paletteOf(cv);
        if (pal) gl.setPalette(pal);
      }
      return gl;
    };

    const draw = () => {
      raf = 0;
      if (document.hidden) return;
      const w = cv.clientWidth || window.innerWidth;
      const h = cv.clientHeight || window.innerHeight;
      const r = ensure();
      if (!r || w < 1 || h < 1) return;
      r.resize(w, h, window.devicePixelRatio || 1);
      const column = Math.min(620, w * 0.36);
      r.draw({
        time: reduce ? 0 : window.scrollY / 140,
        center: [w / 2, h / 2],
        keep: [w / 2, h / 2, column, h],
        // on phones text fills the width, and the bright white clouds need a stronger clearing
        keepStrength: w >= 768 ? 0.62 : printed === 'glass' ? 0.7 : 0.4,
        keepSoft: Math.max(120, w * 0.16),
        light: [0, 0, 0],
        rings: [],
      });
      if (!cv.hasAttribute('data-live')) cv.setAttribute('data-live', '');
    };
    const request = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    const onScroll = () => {
      if (!reduce) request();
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      gl = null;
      cv.removeAttribute('data-live');
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', request);
    window.addEventListener(LOOK_EVENT, request);
    document.addEventListener('visibilitychange', request);
    cv.addEventListener('webglcontextlost', onLost);
    cv.addEventListener('webglcontextrestored', request);
    request();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', request);
      window.removeEventListener(LOOK_EVENT, request);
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
 * The backdrop of a hero or band: one halftone field that prints the active look. The parent needs
 * `position: relative; isolation: isolate`.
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
    <HalftoneField
      fade={FADES[variant]}
      {...halftone}
      className={cn(`wl-ht--${variant}`, halftone.className)}
    />
  );
}

const NO_FADE = [0, 0] as const;

/**
 * A sheet of one plain colour laid across the page (`--sheet` in site.css: white on glass, cyan in
 * ink), so a statement stands apart from what is above and below it. Its edges are printed: the dots
 * of the page grow until they merge into the sheet, and shrink back to the page after it.
 */
export function Sheet({ seed = 0, children }: { seed?: number; children: ReactNode }) {
  return (
    <div className="wl-sheet">
      <div className="wl-edge" aria-hidden>
        <HalftoneField scene="edge" seed={seed} fade={NO_FADE} />
      </div>
      <div className="wl-sheet__body">{children}</div>
      <div className="wl-edge wl-edge--out" aria-hidden>
        <HalftoneField scene="edge" seed={seed + 1} fade={NO_FADE} />
      </div>
    </div>
  );
}
