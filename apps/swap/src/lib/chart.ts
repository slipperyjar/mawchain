/** Which token the pair panel charts (its DEGEN price): the "to" token first, then the "from". */
import { taFromDenom } from '@degen/sdk';

export function chartDenom(denomIn: string | null, denomOut: string | null): string | null {
  if (denomOut && taFromDenom(denomOut)) return denomOut;
  if (denomIn && taFromDenom(denomIn)) return denomIn;
  return null;
}
