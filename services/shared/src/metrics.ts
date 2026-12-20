/**
 * Prometheus metrics (P06 §1): one registry per process, served on its own port so `/metrics`
 * never shares the public API listener.
 */
import { createServer, type Server } from 'node:http';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';
import type { Logger } from './log.ts';

export { Counter, Gauge, Histogram, Registry };

export function createRegistry(service: string): Registry {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });
  return registry;
}

/** Serves `GET /metrics`; port 0 disables the server. */
export function serveMetrics(
  registry: Registry,
  port: number,
  log: Logger,
  host = '0.0.0.0',
): Server | null {
  if (port === 0) return null;
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || (req.url ?? '').split('?')[0] !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    registry
      .metrics()
      .then((body) => {
        res.writeHead(200, { 'content-type': registry.contentType }).end(body);
      })
      .catch((e: unknown) => {
        res.writeHead(500).end(e instanceof Error ? e.message : 'metrics error');
      });
  });
  server.listen(port, host, () => log.info({ port }, 'metrics listening'));
  return server;
}
