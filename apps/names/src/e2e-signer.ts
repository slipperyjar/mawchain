/**
 * Localnet e2e only (`pnpm --filter @degen/names e2e`): a TEST ONLY in-memory signer from the
 * mnemonic the e2e runner puts in sessionStorage. This module is imported only when the bundle is
 * built with VITE_NAMES_E2E=1 (scripts/e2e-localnet.ts); regular builds tree-shake it away, so no
 * production bundle can sign with a key that is not in the user's wallet.
 */
import { DegenClient, connectWallet, type Signer } from '@degen/sdk';
import { getNetwork } from '@degen/sdk/core';

export const E2E_MNEMONIC_KEY = 'degen:e2e-mnemonic';

export async function e2eSigner(): Promise<Signer | undefined> {
  const network = getNetwork();
  if (network.env !== 'local') return undefined;
  const mnemonic = sessionStorage.getItem(E2E_MNEMONIC_KEY);
  if (!mnemonic) return undefined;
  return connectWallet('local', { client: new DegenClient({ network }), mnemonic, appId: 'names' });
}
