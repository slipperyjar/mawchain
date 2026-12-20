import type { ServiceHealth } from '@degen/types';
export { KEYS } from '@degen/service-shared';

export interface ServiceHealthLike extends ServiceHealth {
  indexerHeight: number;
  indexerLagBlocks: number;
}
