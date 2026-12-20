/// <reference lib="webworker" />
/** Portfolio value history off the main thread (P13 §5: heavy PnL work in a Web Worker). */
import { valueHistory, type HistoryInput } from '../lib/history';

self.onmessage = (e: MessageEvent<{ id: number; input: HistoryInput }>) => {
  const { id, input } = e.data;
  try {
    self.postMessage({ id, points: valueHistory(input) });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
