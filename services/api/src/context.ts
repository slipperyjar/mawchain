/** Everything a route needs, created once in main.ts (or by the tests). */
import type { ApiEnv, Logger, Redis, Sql } from '@degen/service-shared';
import type { ApiMetrics } from './metrics.ts';
import type { MediaStore } from './media.ts';

export interface Deps {
  sql: Sql;
  redis: Redis;
  env: ApiEnv;
  log: Logger;
  metrics: ApiMetrics;
  media: MediaStore | null;
  isAllowedOrigin: (origin: string) => boolean;
  /** Outbound HTTP for X OAuth and chain REST; tests inject a fake. */
  fetch: typeof fetch;
}
