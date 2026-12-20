import { useMediaQuery } from './useMediaQuery';

/**
 * `prefers-reduced-motion: reduce` (03 §5). When true, components drop row flashes, number roll and
 * glow pulses and switch values instantly.
 */
export function useReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}
