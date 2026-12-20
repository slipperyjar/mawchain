/** API metrics (P06 §1): `ws_clients`, `ws_msgs_per_sec`, request counts and latency. */
import { Counter, Gauge, Histogram, createRegistry, type Registry } from '@degen/service-shared';

export interface ApiMetrics {
  registry: Registry;
  wsClients: Gauge;
  wsMsgsPerSec: Gauge;
  wsMessages: Counter;
  wsDropped: Counter;
  requests: Counter<'route' | 'method' | 'status'>;
  latency: Histogram<'route'>;
}

export function createApiMetrics(): ApiMetrics {
  const registry = createRegistry('api');
  return {
    registry,
    wsClients: new Gauge({
      name: 'degen_ws_clients',
      help: 'Open WebSocket connections',
      registers: [registry],
    }),
    wsMsgsPerSec: new Gauge({
      name: 'degen_ws_msgs_per_sec',
      help: 'WS frames sent to clients per second (last second)',
      registers: [registry],
    }),
    wsMessages: new Counter({
      name: 'degen_ws_messages_sent_total',
      help: 'WS frames sent to clients',
      registers: [registry],
    }),
    wsDropped: new Counter({
      name: 'degen_ws_slow_consumers_total',
      help: 'WS connections closed for back-pressure',
      registers: [registry],
    }),
    requests: new Counter({
      name: 'degen_http_requests_total',
      help: 'HTTP requests',
      labelNames: ['route', 'method', 'status'] as const,
      registers: [registry],
    }),
    latency: new Histogram({
      name: 'degen_http_request_ms',
      help: 'HTTP request latency (ms)',
      labelNames: ['route'] as const,
      buckets: [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500],
      registers: [registry],
    }),
  };
}
