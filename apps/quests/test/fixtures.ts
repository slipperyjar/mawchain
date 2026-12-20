import { toBech32 } from '@degen/sdk/address';

/** A valid account address whose bytes are all `n`. */
export const addr = (n: number) => toBech32(new Uint8Array(20).fill(n));
