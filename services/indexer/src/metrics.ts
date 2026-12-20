/** Indexer metrics (P06 §1): height, lag, block processing time, WS publish rate. */
import { Counter, Gauge, Histogram, createRegistry, type Registry } from '@degen/service-shared';

export interface IndexerMetrics {
  registry: Registry;
  height: Gauge;
  lag: Gauge;
  blockMs: Histogram;
  trades: Counter;
  errors: Counter;
  wsPublished: Counter;
  statsMs: Histogram;
  metadataFetched: Counter<'result'>;
}

export function createIndexerMetrics(): IndexerMetrics {
  const registry = createRegistry('indexer');
  return {
    registry,
    height: new Gauge({
      name: 'degen_indexer_height',
      help: 'Last fully processed block',
      registers: [registry],
    }),
    lag: new Gauge({
      name: 'degen_indexer_lag_blocks',
      help: 'Chain height minus indexer height',
      registers: [registry],
    }),
    blockMs: new Histogram({
      name: 'degen_block_process_ms',
      help: 'Time to process and commit one block (ms)',
      buckets: [1, 2, 5, 10, 25, 50, 100, 150, 250, 500, 1000, 2500],
      registers: [registry],
    }),
    trades: new Counter({
      name: 'degen_indexer_trades_total',
      help: 'Trades indexed',
      registers: [registry],
    }),
    errors: new Counter({
      name: 'degen_indexer_block_errors_total',
      help: 'Failed block transactions (retried)',
      registers: [registry],
    }),
    wsPublished: new Counter({
      name: 'degen_indexer_ws_published_total',
      help: 'WS messages published to Redis',
      registers: [registry],
    }),
    statsMs: new Histogram({
      name: 'degen_stats_tick_ms',
      help: 'Duration of one stats worker tick (ms)',
      buckets: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
      registers: [registry],
    }),
    metadataFetched: new Counter({
      name: 'degen_nft_metadata_fetch_total',
      help: 'NFT metadata fetches by result',
      labelNames: ['result'] as const,
      registers: [registry],
    }),
  };
}
