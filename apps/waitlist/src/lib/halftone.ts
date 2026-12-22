/**
 * The halftone prints of the site (03 §11.5). The ink look uses the screen of the ink reel: a
 * procedural grayscale "photograph" (a whirlpool, marbled smoke or cumulus) printed through a 45°
 * dot screen; dots grow with the light and the brightest light merges them into the highlight
 * colour. The glass look prints the fluted glass itself (`flutes`): white dots on the cyan field
 * through a square screen, growing with the light from left to right, one band per rib.
 *
 * WebGL 1 in two passes, so phones keep up: the field (the costly noise) is drawn at a quarter of
 * the CSS size into a texture, then the dot screen samples it at full device resolution. Colours
 * come from the caller (CSS tokens), never from literals here.
 */

import type { Look } from './look.ts';

export type HalftoneScene = 'vortex' | 'smoke' | 'clouds' | 'flutes' | 'edge' | 'edgeRibs';

export type Rgb = readonly [number, number, number];

export interface HalftonePalette {
  /** the paper under the dots */
  dark: Rgb;
  /** the ink of the dots */
  dot: Rgb;
  /** the colour where the brightest dots merge */
  hi: Rgb;
}

export interface HalftoneOptions {
  scene: HalftoneScene;
  /** shifts the noise, so every page prints a different picture */
  seed?: number;
  /**
   * clouds: where the cloud tops sit, 0 = top edge, 1 = bottom edge (default 0.52);
   * flutes: how far from the left edge the light starts, 0…1 of the width (default 0)
   */
  horizon?: number;
  /** fractions of the height over which the print fades out at the top and the bottom edge */
  fade?: readonly [top: number, bottom: number];
  /** dot cell in CSS px (default: `cellSize` of the width, times `cellScale`) */
  cell?: number;
  /** multiplies the default cell: larger dots (default 1) */
  cellScale?: number;
  /** angle of the dot screen in degrees: 45 (default) as on the ink reel, 0 for a square grid */
  screenAngle?: number;
  /**
   * each dot takes the light at its own centre, so dots stay round and even and a column of the
   * picture prints as a crisp column of dots (default: every pixel reads its own light)
   */
  dotCenter?: boolean;
  /** CSS px per unit of the picture (default: from the size and the scene; flutes: the rib) */
  unit?: number;
  /** multiplies the default unit: larger, softer forms */
  unitScale?: number;
  /** vertical squash of the whirlpool (default: 1.32 landscape, 0.92 portrait) */
  squash?: number;
  /** scales the light of the picture before rings and the pointer light (default 1) */
  gain?: number;
}

/** One ring of light: centre and radius in CSS px, strength 0…1. */
export type HalftoneRing = readonly [x: number, y: number, radius: number, strength: number];

export interface HalftoneFrame {
  /** seconds; the picture drifts with it */
  time: number;
  /** CSS px: the whirlpool's throat */
  center: readonly [number, number];
  /** CSS px box (cx, cy, half width, half height) where the dots shrink so text reads */
  keep: readonly [number, number, number, number] | null;
  /** how much the keep box darkens, 0…1 */
  keepStrength: number;
  /** CSS px over which the keep box fades out */
  keepSoft: number;
  /** pointer light: CSS px and strength 0…1 */
  light: readonly [number, number, number];
  rings: readonly HalftoneRing[];
}

export const MAX_RINGS = 8;

/** The screen of the glass print: a square grid of larger, even dots (10 px cells, 7.5 on phones). */
export const GLASS_SCREEN = { cellScale: 1.25, screenAngle: 0, dotCenter: true } as const;

/**
 * The print of each look. Glass prints the fluted glass on the glass screen, the brand banner in
 * halftone; ink prints the hero's own picture on the reel's 45° screen. The edge of a sheet grows in
 * ribs on glass and along a cloud line in ink.
 */
export function printOf(look: Look, ink: HalftoneOptions): HalftoneOptions {
  if (look === 'ink') return ink;
  const scene = ink.scene === 'edge' ? 'edgeRibs' : 'flutes';
  return { scene, seed: ink.seed, fade: ink.fade, gain: ink.gain, ...GLASS_SCREEN };
}

const SCENES: Record<HalftoneScene, number> = {
  vortex: 0,
  smoke: 1,
  clouds: 2,
  flutes: 3,
  edge: 4,
  edgeRibs: 5,
};

const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/** Pass 1: the grayscale picture, in CSS px with y down. */
const FIELD = `
precision highp float;
uniform vec2 uField;
uniform vec2 uCss;
uniform float uTime;
uniform float uSeed;
uniform float uUnit;
uniform float uSquash;
uniform float uHorizon;
uniform float uGain;
uniform int uScene;
uniform vec2 uCenter;
uniform vec4 uKeep;
uniform float uKeepK;
uniform float uKeepSoft;
uniform vec2 uFade;
uniform vec3 uLight;
uniform vec4 uRings[${MAX_RINGS}];

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// value noise; per > 0 wraps x with that period (the whirlpool's angle)
float vnoise(vec2 x, float s, float per) {
  vec2 i = floor(x);
  vec2 f = x - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float i0 = i.x;
  float i1 = i.x + 1.0;
  if (per > 0.0) { i0 = mod(i0, per); i1 = mod(i1, per); }
  vec2 o = vec2(s * 17.13, s * 7.71);
  float a = hash(vec2(i0, i.y) + o);
  float b = hash(vec2(i1, i.y) + o);
  float c = hash(vec2(i0, i.y + 1.0) + o);
  float d = hash(vec2(i1, i.y + 1.0) + o);
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

float fbm(vec2 p, int oct, float s, float per) {
  float v = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    v += a * vnoise(p, s + float(i) * 17.0, per);
    n += a;
    p *= 2.0;
    per *= 2.0;
    a *= 0.5;
  }
  return v / n;
}

// a whirlpool seen from above at a slant: streaks follow the spiral arms into a dark throat
float vortex(vec2 p) {
  vec2 d = (p - uCenter) / uUnit;
  d.y *= uSquash;
  float r = length(d) + 1e-4;
  float th = atan(d.y, d.x) + uTime * 0.045;
  float lr = log(r);
  float flow = uTime * 0.05;
  float A = (th + 2.3 * lr) / 6.2831853;
  float f = fbm(vec2(A * 20.0, (lr + flow) * 2.2), 6, 11.0 + uSeed, 20.0);
  float g = fbm(vec2(A * 7.0 + 3.1, (lr + flow) * 1.1 + 7.0), 4, 29.0 + uSeed, 7.0);
  float foam = smoothstep(0.38, 0.8, f * 0.75 + g * 0.35);
  float rr = r + 0.07 * (g - 0.5);
  float throat = smoothstep(0.17, 0.3, rr);
  float lq = (rr - 0.33) / 0.16;
  float lip = exp(-lq * lq);
  float outer = 0.38 + 0.25 * smoothstep(0.5, 1.1, r);
  return throat * (0.08 + foam * (outer + 0.85 * lip)) * (1.0 - 0.35 * smoothstep(1.0, 1.5, r));
}

// marbled smoke, ink in water: domain-warped noise that keeps folding
float smoke(vec2 p) {
  vec2 q = p / uUnit + vec2(uSeed * 3.7, uSeed * 1.9);
  float t = uTime;
  float qx = fbm(q + vec2(t * 0.018, 0.0), 5, 41.0, 0.0);
  float qy = fbm(q + vec2(5.2, 1.3 - t * 0.014), 5, 42.0, 0.0);
  vec2 w = q + 4.0 * vec2(qx, qy);
  float rx = fbm(w + vec2(1.7 + t * 0.01, 9.2), 5, 43.0, 0.0);
  float ry = fbm(w + vec2(8.3, 2.8 - t * 0.01), 5, 44.0, 0.0);
  float f = fbm(q + 4.0 * vec2(rx, ry), 5, 45.0, 0.0);
  float v = smoothstep(0.3, 0.72, f) * (0.5 + 0.8 * rx * rx);
  return pow(min(1.0, v), 1.25);
}

// cumulus rising from the bottom edge into a dark sky
float clouds(vec2 p) {
  vec2 q = p / uUnit + vec2(uSeed * 4.1 + uTime * 0.02, uSeed * 2.3);
  float yy = p.y / uCss.y;
  float qx = fbm(q, 4, 1.0, 0.0);
  float qy = fbm(q + vec2(5.2, 1.3), 4, 2.0, 0.0);
  float n = fbm(q + 1.6 * vec2(qx, qy) + vec2(0.0, -uTime * 0.012), 6, 3.0, 0.0);
  float dens = n + 0.62 * (yy - uHorizon) + 0.12 * sin(p.x / uCss.x * 5.0 + uSeed);
  float mask = smoothstep(0.44, 0.56, dens);
  float puff = fbm(q * 2.3 + vec2(9.0, 0.0), 5, 7.0, 0.0);
  float top = smoothstep(0.0, 0.2, 0.72 - dens);
  float lum = 0.3 + 0.9 * (puff - 0.35) + 0.45 * top - 0.25 * smoothstep(0.6, 1.0, yy);
  return mask * clamp(lum, 0.06, 1.0);
}

// fluted glass catching light in scattered patches, the brand banner printed: vertical ribs of
// uUnit px, four dot columns each. Clean cyan shows between the patches: a slow warped noise lights it
// in loose patches, where a rib mirrors the light behind it (first column lit, last shaded), and
// about half of the ribs carry a broken lit line, so straight lines show here and there.
float flutes(vec2 p) {
  float w = uUnit;
  float x = p.x + w * 0.125;
  float k = floor(x / w);
  float col = floor((x / w - k) * 4.0);
  float xs = (k + 0.5) * w - ((col + 0.5) * 0.25 - 0.5) * w * 1.6;
  float t = uTime;
  vec2 q = vec2(xs, p.y) / (w * 4.2) + vec2(uSeed * 3.1, uSeed * 1.7);
  float warp = fbm(q * 0.6 + vec2(t * 0.012, 0.0), 3, 51.0, 0.0);
  float n = fbm(q + 1.4 * vec2(warp, -warp) + vec2(0.0, -t * 0.008), 4, 52.0, 0.0);
  float glow = smoothstep(0.39, 0.7, n);
  float rib = step(0.44, hash(vec2(k, uSeed + 7.0)));
  float run = fbm(vec2(k * 1.31 + uSeed, p.y / (w * 2.5) - t * 0.01), 3, 61.0, 0.0);
  float line = rib * smoothstep(0.46, 0.58, run);
  float lit = 1.0 - step(0.5, col);
  float shade = step(2.5, col);
  float L = 0.36 * glow + lit * (0.24 * line + 0.1 * glow);
  return clamp(L - shade * 0.45 * L, 0.0, 0.46);
}

// the edge of a sheet: dots grow from nothing at the top into a solid fill at the bottom, along a
// slow cloud line
float edge(vec2 p) {
  float y = p.y / uCss.y;
  vec2 q = p / uUnit + vec2(uSeed * 2.3 + uTime * 0.02, uSeed * 1.1);
  float n = fbm(q + 0.8 * fbm(q * 0.7, 3, 81.0, 0.0), 4, 82.0, 0.0);
  float d = y + 1.5 * (n - 0.5) * (1.0 - y);
  return pow(smoothstep(0.12, 0.92, d), 1.2);
}

// the same edge in fluted glass: every rib starts to fill at its own height and ends solid
float edgeRibs(vec2 p) {
  float w = uUnit;
  float x = p.x + w * 0.125;
  float k = floor(x / w);
  float col = floor((x / w - k) * 4.0);
  float y = p.y / uCss.y;
  float swell = vnoise(vec2(k * 0.16 + uSeed, uTime * 0.06), 71.0, 0.0);
  float start = 0.02 + 0.42 * swell + 0.22 * hash(vec2(k, uSeed + 3.0));
  float v = clamp((y - start) / (0.93 - start), 0.0, 1.0);
  float lit = 1.0 - step(0.5, col);
  float shade = step(2.5, col);
  float L = pow(v, 1.5) + step(0.001, v) * lit * 0.14;
  return clamp(L * (1.0 - 0.35 * shade * (1.0 - v)), 0.0, 1.0);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uField.y - gl_FragCoord.y) / uField * uCss;
  float L;
  if (uScene == 0) L = vortex(p);
  else if (uScene == 1) L = smoke(p);
  else if (uScene == 2) L = clouds(p);
  else if (uScene == 3) L = flutes(p);
  else if (uScene == 4) L = edge(p);
  else L = edgeRibs(p);
  L *= uGain;
  for (int i = 0; i < ${MAX_RINGS}; i++) {
    vec4 g = uRings[i];
    if (g.w <= 0.0) continue;
    float dd = (length(p - g.xy) - g.z) / 18.0;
    L += g.w * 0.5 * exp(-dd * dd);
  }
  if (uLight.z > 0.0) {
    vec2 dl = (p - uLight.xy) / 190.0;
    L += uLight.z * 0.34 * exp(-dot(dl, dl));
  }
  if (uKeep.z > 0.0) {
    vec2 q = abs(p - uKeep.xy) - uKeep.zw;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    L *= 1.0 - uKeepK * (1.0 - smoothstep(-0.3 * uKeepSoft, uKeepSoft, d));
  }
  float y = p.y / uCss.y;
  L *= smoothstep(0.0, max(uFade.x, 1e-3), y) * smoothstep(1.0, 1.0 - max(uFade.y, 1e-3), y);
  gl_FragColor = vec4(clamp(L, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`;

/** Pass 2: the dot screen, in device px. */
const SCREEN = `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uCell;
uniform vec3 uDark;
uniform vec3 uDot;
uniform vec3 uHi;
uniform vec2 uRot;
uniform float uSnap;
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 uv = vec2(uRot.x * fc.x + uRot.y * fc.y, uRot.x * fc.y - uRot.y * fc.x) / uCell;
  vec2 id = floor(uv + 0.5);
  vec2 f = uv - id;
  // the light at this pixel, or at the centre of its dot (uSnap): the screen turned back
  vec2 c = id * uCell;
  vec2 at = mix(fc, vec2(uRot.x * c.x - uRot.y * c.y, uRot.y * c.x + uRot.x * c.y), uSnap);
  float l = texture2D(uTex, at / uSize).r;
  l = clamp((l - 0.5) * 1.2 + 0.5, 0.0, 1.0);
  float cov = clamp(uCell * 0.74 * sqrt(l) - length(f) * uCell + 0.5, 0.0, 1.0);
  cov *= smoothstep(0.0, 0.03, l);
  float hw = clamp((l - 0.74) / 0.26, 0.0, 1.0);
  gl_FragColor = vec4(mix(uDark, mix(uDot, uHi, hw), cov), 1.0);
}
`;

type Uniforms<K extends string> = Record<K, WebGLUniformLocation | null>;

const FIELD_UNIFORMS = [
  'uField',
  'uCss',
  'uTime',
  'uSeed',
  'uUnit',
  'uSquash',
  'uHorizon',
  'uGain',
  'uScene',
  'uCenter',
  'uKeep',
  'uKeepK',
  'uKeepSoft',
  'uFade',
  'uLight',
  'uRings',
] as const;
const SCREEN_UNIFORMS = [
  'uTex',
  'uSize',
  'uCell',
  'uDark',
  'uDot',
  'uHi',
  'uRot',
  'uSnap',
] as const;

function compile(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
    gl.attachShader(program, sh);
  }
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

function locate<K extends string>(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  names: readonly K[],
): Uniforms<K> {
  const out = {} as Uniforms<K>;
  for (const n of names) out[n] = gl.getUniformLocation(program, n);
  return out;
}

/** Dot cell in CSS px: finer on phones, where the screen is held closer. */
export function cellSize(cssWidth: number): number {
  return cssWidth < 640 ? 6 : 8;
}

/** Device pixel ratio for the dot pass: at most 2, and fewer pixels on huge screens. */
export function pixelRatio(cssW: number, cssH: number, dpr: number): number {
  const max = Math.min(2, Math.max(1, dpr));
  const budget = 2_600_000;
  const area = Math.max(1, cssW * cssH);
  return Math.max(1, Math.min(max, Math.sqrt(budget / area)));
}

export class HalftoneRenderer {
  private readonly gl: WebGLRenderingContext;
  private readonly field: WebGLProgram;
  private readonly screen: WebGLProgram;
  private readonly fu: Uniforms<(typeof FIELD_UNIFORMS)[number]>;
  private readonly su: Uniforms<(typeof SCREEN_UNIFORMS)[number]>;
  private readonly tex: WebGLTexture;
  private readonly fbo: WebGLFramebuffer;
  private readonly rings = new Float32Array(MAX_RINGS * 4);
  private cssW = 1;
  private cssH = 1;
  private fieldW = 1;
  private fieldH = 1;
  private dpr = 1;
  private palette: HalftonePalette = { dark: [0, 0, 0], dot: [0, 0.8, 1], hi: [1, 1, 1] };

  /** null when the browser has no usable WebGL: the caller keeps its CSS fallback. */
  static create(
    canvas: HTMLCanvasElement,
    opts: HalftoneOptions,
    attrs: WebGLContextAttributes = {},
  ): HalftoneRenderer | null {
    let gl: WebGLRenderingContext | null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        powerPreference: 'low-power',
        ...attrs,
      });
    } catch {
      gl = null;
    }
    if (!gl) return null;
    try {
      return new HalftoneRenderer(gl, opts);
    } catch {
      return null;
    }
  }

  private constructor(
    gl: WebGLRenderingContext,
    private opts: HalftoneOptions,
  ) {
    this.gl = gl;
    const field = compile(gl, VERTEX, FIELD);
    const screen = compile(gl, VERTEX, SCREEN);
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    const quad = gl.createBuffer();
    if (!field || !screen || !tex || !fbo || !quad) throw new Error('halftone: WebGL setup failed');
    this.field = field;
    this.screen = screen;
    this.fu = locate(gl, field, FIELD_UNIFORMS);
    this.su = locate(gl, screen, SCREEN_UNIFORMS);
    this.tex = tex;
    this.fbo = fbo;

    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.allocate();
  }

  private allocate(): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      this.fieldW,
      this.fieldH,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  /** Sizes the drawing buffer; `dpr` is the device pixel ratio of the page. */
  resize(cssW: number, cssH: number, dpr: number): void {
    const w = Math.max(1, Math.round(cssW));
    const h = Math.max(1, Math.round(cssH));
    const ratio = pixelRatio(w, h, dpr);
    const fw = Math.max(1, Math.ceil(w / 4));
    const fh = Math.max(1, Math.ceil(h / 4));
    const canvas = this.gl.canvas as HTMLCanvasElement;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    this.cssW = w;
    this.cssH = h;
    this.dpr = ratio;
    if (fw !== this.fieldW || fh !== this.fieldH) {
      this.fieldW = fw;
      this.fieldH = fh;
      this.allocate();
    }
  }

  setPalette(palette: HalftonePalette): void {
    this.palette = palette;
  }

  /** Prints another picture on the same canvas (a look switch): the shaders stay, no new context. */
  setOptions(opts: HalftoneOptions): void {
    this.opts = opts;
  }

  draw(frame: HalftoneFrame): void {
    const { gl, fu, su, cssW, cssH } = this;
    if (gl.isContextLost()) return;
    const portrait = cssH > cssW;

    // pass 1: the picture, a quarter of the CSS size
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.fieldW, this.fieldH);
    gl.useProgram(this.field);
    gl.uniform2f(fu.uField, this.fieldW, this.fieldH);
    gl.uniform2f(fu.uCss, cssW, cssH);
    gl.uniform1f(fu.uTime, frame.time);
    gl.uniform1f(fu.uSeed, this.opts.seed ?? 0);
    gl.uniform1f(fu.uUnit, this.opts.unit ?? this.unit() * (this.opts.unitScale ?? 1));
    gl.uniform1f(fu.uSquash, this.opts.squash ?? (portrait ? 0.92 : 1.32));
    gl.uniform1f(fu.uHorizon, this.opts.horizon ?? (this.opts.scene === 'flutes' ? 0 : 0.52));
    gl.uniform1f(fu.uGain, this.opts.gain ?? 1);
    gl.uniform1i(fu.uScene, SCENES[this.opts.scene]);
    gl.uniform2f(fu.uCenter, frame.center[0], frame.center[1]);
    const k = frame.keep;
    gl.uniform4f(fu.uKeep, k?.[0] ?? 0, k?.[1] ?? 0, k?.[2] ?? 0, k?.[3] ?? 0);
    gl.uniform1f(fu.uKeepK, k ? frame.keepStrength : 0);
    gl.uniform1f(fu.uKeepSoft, Math.max(1, frame.keepSoft));
    const fade = this.opts.fade ?? [0, 0];
    gl.uniform2f(fu.uFade, fade[0], fade[1]);
    gl.uniform3f(fu.uLight, frame.light[0], frame.light[1], frame.light[2]);
    this.rings.fill(0);
    frame.rings.slice(-MAX_RINGS).forEach((r, i) => this.rings.set(r, i * 4));
    gl.uniform4fv(fu.uRings, this.rings);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // pass 2: the dot screen, full device resolution
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(this.screen);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(su.uTex, 0);
    gl.uniform2f(su.uSize, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1f(su.uCell, this.cell() * this.dpr);
    gl.uniform3fv(su.uDark, this.palette.dark);
    gl.uniform3fv(su.uDot, this.palette.dot);
    gl.uniform3fv(su.uHi, this.palette.hi);
    const angle = ((this.opts.screenAngle ?? 45) * Math.PI) / 180;
    gl.uniform2f(su.uRot, Math.cos(angle), Math.sin(angle));
    gl.uniform1f(su.uSnap, this.opts.dotCenter ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** The dot cell in CSS px. */
  private cell(): number {
    return this.opts.cell ?? cellSize(this.cssW) * (this.opts.cellScale ?? 1);
  }

  /** CSS px per unit of the picture: the whirlpool's radius, a smoke fold, a rib of four dots. */
  private unit(): number {
    const { cssW, cssH } = this;
    switch (this.opts.scene) {
      case 'flutes':
      case 'edgeRibs':
        return this.cell() * 4;
      case 'vortex':
        return cssH > cssW ? Math.max(cssW * 1.25, cssH * 0.62) : Math.max(cssW * 0.62, cssH * 1.1);
      case 'smoke':
        return Math.max(220, Math.min(cssW, 1600) * 0.24);
      case 'clouds':
      case 'edge':
        return Math.max(150, Math.min(cssW, 1600) * 0.15);
    }
  }

  /** Gives the GL context back to the browser (they are few): for one-off prints. */
  release(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteProgram(this.field);
    gl.deleteProgram(this.screen);
    gl.deleteTexture(this.tex);
    gl.deleteFramebuffer(this.fbo);
  }
}

/**
 * One still print on a plain 2D canvas (the share card): drawn through a short-lived WebGL canvas
 * at 1 px per CSS px, copied out, and the GL context let go. Null without WebGL.
 */
export function printHalftone(
  width: number,
  height: number,
  opts: HalftoneOptions,
  frame: HalftoneFrame,
  palette: HalftonePalette,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const glCanvas = document.createElement('canvas');
  const r = HalftoneRenderer.create(glCanvas, opts, { preserveDrawingBuffer: true });
  if (!r) return null;
  try {
    r.resize(width, height, 1);
    r.setPalette(palette);
    r.draw(frame);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(glCanvas, 0, 0, width, height);
    return out;
  } finally {
    r.dispose();
    r.release();
  }
}

/** `#RRGGBB` (a brand constant from `MAW_COLORS`) → 0…1 RGB channels. */
export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * A CSS colour (a token's computed value) → 0…1 RGB channels, as the shader mixes them. Uses a 2D
 * canvas to normalise any colour syntax; null when it cannot be read.
 */
export function cssColorToRgb(value: string): Rgb | null {
  const v = value.trim();
  if (!v || typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 1;
  cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [(d[0] ?? 0) / 255, (d[1] ?? 0) / 255, (d[2] ?? 0) / 255];
}

/** The palette from the `--ht-dark`, `--ht-dot` and `--ht-hi` properties of an element. */
export function paletteOf(el: Element): HalftonePalette | null {
  const css = getComputedStyle(el);
  const dark = cssColorToRgb(css.getPropertyValue('--ht-dark'));
  const dot = cssColorToRgb(css.getPropertyValue('--ht-dot'));
  const hi = cssColorToRgb(css.getPropertyValue('--ht-hi'));
  return dark && dot && hi ? { dark, dot, hi } : null;
}

/**
 * The box (CSS px, relative to `frame`) around the visible text, buttons and `[data-keep]` marks
 * inside `el`: text nodes measured with a Range, so a block that spans the page counts only as wide
 * as its words. Screen-reader-only copies are skipped. Null when nothing is laid out.
 */
export function textBox(el: Element, frame: DOMRect): [number, number, number, number] | null {
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  const add = (rect: DOMRect) => {
    if (rect.width < 1 || rect.height < 1) return;
    l = Math.min(l, rect.left);
    t = Math.min(t, rect.top);
    r = Math.max(r, rect.right);
    b = Math.max(b, rect.bottom);
  };
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim() || n.parentElement?.closest('.dg-sr-only')) continue;
    range.selectNodeContents(n);
    add(range.getBoundingClientRect());
  }
  for (const box of el.querySelectorAll('.dg-btn, [data-keep]')) add(box.getBoundingClientRect());
  if (!Number.isFinite(l)) return null;
  return [(l + r) / 2 - frame.left, (t + b) / 2 - frame.top, (r - l) / 2, (b - t) / 2];
}
