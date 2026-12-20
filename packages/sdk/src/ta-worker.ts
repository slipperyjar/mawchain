/**
 * Web Worker entry for TA salt search (01 §2.3). Load it with your bundler's worker support and
 * pass the instance to grindSalt:
 *
 *   import GrindWorker from '@degen/sdk/ta/worker?worker';           // Vite
 *   const { salt, ta } = await grindSalt(creator, 'dgn', { worker: new GrindWorker(), signal });
 *
 * Protocol: GrindWorkerRequest in, GrindWorkerResponse out (see ta.ts). One worker can serve
 * several searches one after another; `cancel` stops the running one.
 */
import { fromHex } from './bytes.ts';
import { grindChunk } from './ta.ts';
import type { GrindWorkerRequest, GrindWorkerResponse } from './ta.ts';

const CHUNK = 8192;

interface WorkerScope {
  onmessage: ((ev: MessageEvent<GrindWorkerRequest>) => void) | null;
  postMessage(msg: GrindWorkerResponse): void;
}

const scope = globalThis as unknown as WorkerScope;
const cancelled = new Set<number>();

async function run(req: Extract<GrindWorkerRequest, { type: 'grind' }>): Promise<void> {
  const creator = fromHex(req.creatorHex);
  const start = fromHex(req.startHex);
  let done = 0;
  while (done < req.maxTries) {
    if (cancelled.delete(req.id)) return;
    const step = grindChunk(creator, req.suffix, start, done, Math.min(CHUNK, req.maxTries - done));
    if (step.result) {
      scope.postMessage({
        type: 'done',
        id: req.id,
        saltHex: step.result.saltHex,
        ta: step.result.ta,
        tries: step.tries,
      });
      return;
    }
    done = step.tries;
    scope.postMessage({ type: 'progress', id: req.id, tries: done });
    // Yield so that a `cancel` message can be delivered between chunks.
    await new Promise<void>((r) => setTimeout(r, 0));
  }
  scope.postMessage({
    type: 'error',
    id: req.id,
    code: 'ErrTaSuffix',
    message: `no salt with suffix "${req.suffix}" in ${req.maxTries} tries`,
  });
}

scope.onmessage = (ev) => {
  const req = ev.data;
  if (req.type === 'cancel') {
    cancelled.add(req.id);
    return;
  }
  run(req).catch((e: unknown) => {
    scope.postMessage({
      type: 'error',
      id: req.id,
      code: 'WORKER_FAILED',
      message: e instanceof Error ? e.message : String(e),
    });
  });
};
