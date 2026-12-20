// @vitest-environment node
/**
 * The deploy form's vanity search (P11 §6): grindSalt driving the real `@degen/sdk/ta/worker`
 * module finds a 3-character suffix in under 2 s. The worker module runs in this thread behind
 * a message-passing adapter (the same protocol a DOM Worker carries), so CI needs no browser.
 *
 * The search length is geometric (mean 32^3 tries for 3 characters), so one run with a random
 * start can take any number of tries. The test pins the start and checks the measured speed
 * against the mean instead of the wall time of a single lucky or unlucky run.
 */
import { TA_VANITY_SUFFIX } from '@degen/config';
import {
  deriveTA,
  grindSalt,
  isTA,
  toBech32,
  type GrindWorkerLike,
  type GrindWorkerRequest,
  type GrindWorkerResponse,
} from '@degen/sdk';
import { beforeAll, describe, expect, it } from 'vitest';

const CREATOR = toBech32(Uint8Array.from({ length: 20 }, (_, i) => i + 1));
/** A fixed start that needs more than the mean number of tries for the suffix on this network. */
const START = new Uint8Array(32).fill(37);

type Listener = (ev: { data: GrindWorkerResponse }) => void;
interface FakeScope {
  onmessage: ((ev: { data: GrindWorkerRequest }) => void) | null;
  postMessage: (msg: GrindWorkerResponse) => void;
}

let worker: GrindWorkerLike;

beforeAll(async () => {
  const listeners = new Set<Listener>();
  const scope = globalThis as unknown as FakeScope;
  scope.postMessage = (msg) => setTimeout(() => listeners.forEach((l) => l({ data: msg })), 0);
  await import('@degen/sdk/ta/worker');
  worker = {
    postMessage: (msg) => setTimeout(() => scope.onmessage?.({ data: msg }), 0),
    addEventListener: (_type, cb) => listeners.add(cb),
    removeEventListener: (_type, cb) => listeners.delete(cb),
  };
});

describe('vanity TA through the grind worker', () => {
  it('uses a 3-character suffix on this network', () => {
    expect(TA_VANITY_SUFFIX).toHaveLength(3);
  });

  it('finds the suffix in under 2 s on average and the salt derives that TA', async () => {
    const suffix = TA_VANITY_SUFFIX ?? 'dgn';
    const progress: number[] = [];
    const t0 = performance.now();
    const r = await grindSalt(CREATOR, suffix, {
      worker,
      start: START,
      onProgress: (n) => progress.push(n),
    });
    const ms = performance.now() - t0;
    const meanTries = 32 ** suffix.length;

    expect((ms / r.tries) * meanTries).toBeLessThan(2_000);
    expect(r.ta.endsWith(suffix)).toBe(true);
    expect(isTA(r.ta)).toBe(true);
    expect(deriveTA(CREATOR, r.saltHex)).toBe(r.ta);
    expect(r.tries).toBeGreaterThan(0);
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i]).toBeGreaterThan(progress[i - 1]!);
    }
  });

  it('stops when the form unmounts (abort)', async () => {
    const ctrl = new AbortController();
    const run = grindSalt(CREATOR, 'zzzz', { worker, signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 20);
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('gives up with ErrTaSuffix after maxTries', async () => {
    await expect(grindSalt(CREATOR, 'zzzz', { worker, maxTries: 1_000 })).rejects.toMatchObject({
      code: 'ErrTaSuffix',
    });
  });
});
