/**
 * Faucet metrics (02 §12.2), served on METRICS_PORT (default 9466) for Prometheus job `faucet`.
 * Amounts are never exported: `degen_faucet_balance_low` is the BigInt comparison done here.
 */
import { Counter, Gauge, Histogram, createRegistry } from '@degen/service-shared';

export function createFaucetMetrics() {
  const registry = createRegistry('faucet');
  return {
    registry,
    balanceLow: new Gauge({
      name: 'degen_faucet_balance_low',
      help: '1 when the faucet balance is below FAUCET_LOW_BALANCE',
      registers: [registry],
    }),
    queue: new Gauge({
      name: 'degen_faucet_queue',
      help: 'Claims waiting for a batch',
      registers: [registry],
    }),
    sendErrors: new Counter({
      name: 'degen_faucet_send_errors_total',
      help: 'Batches rejected by the chain or failed to broadcast',
      registers: [registry],
    }),
    claims: new Counter({
      name: 'degen_faucet_claims_total',
      help: 'Claim requests by result (accepted or the refusal reason)',
      labelNames: ['result'] as const,
      registers: [registry],
    }),
    paid: new Counter({
      name: 'degen_faucet_paid_total',
      help: 'Claims that reached a final state on chain',
      labelNames: ['status'] as const,
      registers: [registry],
    }),
    batchSize: new Histogram({
      name: 'degen_faucet_batch_size',
      help: 'Recipients per MsgMultiSend',
      buckets: [1, 2, 5, 10, 20, 30, 40, 50],
      registers: [registry],
    }),
  };
}

export type FaucetMetrics = ReturnType<typeof createFaucetMetrics>;
