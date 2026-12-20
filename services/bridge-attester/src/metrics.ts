/**
 * Attester metrics, served on METRICS_PORT (default 9467) for Prometheus job `bridge-attester`. Amounts are never
 * exported as floats: reconciliation exports 1/0 and the exact numbers go to the log and `bridge.reconciliations`.
 */
import { Counter, Gauge, createRegistry } from '@degen/service-shared';

export function createBridgeMetrics() {
  const registry = createRegistry('bridge-attester');
  return {
    registry,
    paused: new Gauge({
      name: 'degen_bridge_paused',
      help: '1 when the bridge is paused on this side (degen or an external chain id)',
      labelNames: ['side'] as const,
      registers: [registry],
    }),
    cursor: new Gauge({
      name: 'degen_bridge_cursor',
      help: 'Deposit scan position: EVM block or Solana deposit nonce',
      labelNames: ['chain'] as const,
      registers: [registry],
    }),
    lag: new Gauge({
      name: 'degen_bridge_scan_lag',
      help: 'Blocks (EVM) or deposits (Solana) finalized but not scanned yet',
      labelNames: ['chain'] as const,
      registers: [registry],
    }),
    votes: new Counter({
      name: 'degen_bridge_votes_total',
      help: 'Inbound votes by result: submitted, duplicate, rejected',
      labelNames: ['chain', 'result'] as const,
      registers: [registry],
    }),
    signatures: new Counter({
      name: 'degen_bridge_signatures_total',
      help: 'Release signatures by result: submitted, duplicate, failed',
      labelNames: ['chain', 'result'] as const,
      registers: [registry],
    }),
    payloadMismatch: new Counter({
      name: 'degen_bridge_payload_mismatch_total',
      help: 'Withdrawals whose chain release payload differs from the locally computed one (never signed)',
      labelNames: ['chain'] as const,
      registers: [registry],
    }),
    releases: new Counter({
      name: 'degen_bridge_releases_total',
      help: 'Relayed releases by result: released, already, failed',
      labelNames: ['chain', 'result'] as const,
      registers: [registry],
    }),
    reconcileOk: new Gauge({
      name: 'degen_bridge_reconcile_ok',
      help: '1 when the wrapped supply on Degen is covered by the vault on the origin chain',
      labelNames: ['chain', 'asset'] as const,
      registers: [registry],
    }),
    reconcileRuns: new Counter({
      name: 'degen_bridge_reconcile_runs_total',
      help: 'Reconciliation runs by result: ok, mismatch, error',
      labelNames: ['result'] as const,
      registers: [registry],
    }),
    autoPauses: new Counter({
      name: 'degen_bridge_auto_pause_total',
      help: 'Pauses sent by the reconcile loop, by side',
      labelNames: ['side'] as const,
      registers: [registry],
    }),
    rejections: new Gauge({
      name: 'degen_bridge_rejections_pending',
      help: 'Deposits x/bridge refused that wait for a retry',
      registers: [registry],
    }),
    backlog: new Gauge({
      name: 'degen_bridge_backlog',
      help: 'Items waiting per stage: signing (withdrawals collecting signatures), release (signed, not paid out), queued (deposits over the daily window)',
      labelNames: ['chain', 'stage'] as const,
      registers: [registry],
    }),
    oldestPending: new Gauge({
      name: 'degen_bridge_oldest_pending_seconds',
      help: 'Age of the oldest item waiting in a stage (0 when the stage is empty)',
      labelNames: ['chain', 'stage'] as const,
      registers: [registry],
    }),
    gasBalance: new Gauge({
      name: 'degen_bridge_gas_balance',
      help: 'Gas wallet balance in base units (relayers on external chains, the operator on Degen). Alerting only: never used as an amount',
      labelNames: ['side', 'wallet'] as const,
      registers: [registry],
    }),
    reconcileMargin: new Gauge({
      name: 'degen_bridge_reconcile_margin',
      help: 'Vault minus wrapped supply in base units (negative = shortfall). Alerting only: never used as an amount',
      labelNames: ['chain', 'asset'] as const,
      registers: [registry],
    }),
    errors: new Counter({
      name: 'degen_bridge_errors_total',
      help: 'Loop errors by component',
      labelNames: ['component'] as const,
      registers: [registry],
    }),
  };
}

export type BridgeMetrics = ReturnType<typeof createBridgeMetrics>;
