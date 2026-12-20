/**
 * Starts the MOCK Indexer API + WS (test/mock-server.ts) for local app development until P06 ships.
 *
 *   pnpm --filter @degen/sdk mock                 # http://127.0.0.1:8080/v1, ws://127.0.0.1:8080/v1/ws
 *   pnpm --filter @degen/sdk mock -- --port 8081 --tick 500 --seed 7 --log
 *
 * Point apps at it with VITE_API_URL / VITE_API_WS_URL (see .env.example). The default port is the
 * api port of the local network (00 §6), so apps work without any override.
 */
import { parseArgs } from 'node:util';
import { ENDPOINTS } from '@degen/config';
import { startMockServer } from '../test/mock-server.ts';

const { values } = parseArgs({
  options: {
    port: { type: 'string' },
    host: { type: 'string', default: '127.0.0.1' },
    tick: { type: 'string', default: '1000' },
    seed: { type: 'string', default: '42' },
    log: { type: 'boolean', default: false },
  },
});

const defaultPort = Number(new URL(ENDPOINTS.local.api).port || 8080);
const server = await startMockServer({
  port: values.port ? Number(values.port) : defaultPort,
  host: values.host,
  tickMs: Number(values.tick),
  seed: Number(values.seed),
  log: values.log,
});

console.log(`MOCK Indexer API (not P06): ${server.url}`);
console.log(`MOCK WebSocket:             ${server.wsUrl}`);
console.log(
  `${server.chain.order.length} tokens, ${server.chain.pools.size} pools, ${server.chain.collections.size} NFT collections; a block every ${values.tick} ms`,
);

const stop = () => {
  void server.close().then(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
