/**
 * Synthesised UI sounds (03 §5): radio «click» on trade execution and a soft tick on copy.
 * Off by default; the switch lives in localStorage so it survives reloads and syncs across tabs.
 */
export type SoundName = 'click' | 'tick';

export const SOUND_STORAGE_KEY = 'degen:sound';

type Listener = (enabled: boolean) => void;
const listeners = new Set<Listener>();
let ctx: AudioContext | null = null;

function readStored(): boolean {
  try {
    return globalThis.localStorage?.getItem(SOUND_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

let enabled = readStored();

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== SOUND_STORAGE_KEY) return;
    enabled = e.newValue === '1';
    listeners.forEach((l) => l(enabled));
  });
}

export function isSoundEnabled(): boolean {
  return enabled;
}

export function setSoundEnabled(next: boolean): void {
  enabled = next;
  try {
    globalThis.localStorage?.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
  } catch {
    // private mode: keep the in-memory value
  }
  if (next) audio(); // created inside the user gesture that flipped the switch
  listeners.forEach((l) => l(enabled));
}

export function subscribeSound(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Plays a sound if the user enabled sound. Safe to call anywhere; never throws. */
export function playSound(name: SoundName): void {
  if (!enabled) return;
  const ac = audio();
  if (!ac) return;
  try {
    if (ac.state === 'suspended') void ac.resume();
    if (name === 'click') radioClick(ac);
    else tick(ac);
  } catch {
    // audio is decoration; failures are silent
  }
}

function radioClick(ac: AudioContext): void {
  const t = ac.currentTime;
  // Short band-passed noise burst = push-to-talk squelch.
  const len = Math.floor(ac.sampleRate * 0.06);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const noise = ac.createBufferSource();
  noise.buffer = buf;
  const band = ac.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 1900;
  band.Q.value = 1.2;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.18, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
  noise.connect(band).connect(g).connect(ac.destination);
  noise.start(t);
  noise.stop(t + 0.07);
  // Mechanical key click on top.
  const osc = ac.createOscillator();
  osc.type = 'square';
  osc.frequency.setValueAtTime(2600, t);
  osc.frequency.exponentialRampToValueAtTime(900, t + 0.012);
  const og = ac.createGain();
  og.gain.setValueAtTime(0.06, t);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);
  osc.connect(og).connect(ac.destination);
  osc.start(t);
  osc.stop(t + 0.02);
}

function tick(ac: AudioContext): void {
  const t = ac.currentTime;
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = 2400;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.05, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  osc.connect(g).connect(ac.destination);
  osc.start(t);
  osc.stop(t + 0.04);
}
