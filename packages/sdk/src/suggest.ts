/**
 * "Add network" without connecting (P16 hub, docs): asks Keplr or Leap to add the chain from the
 * chain info of 01 §16 (`experimentalSuggestChain`). Degen Wallet ships the network built in, so it
 * needs no suggestion. Browser-light: no CosmJS, safe to import on a landing page.
 */
import { getEnv, type DegenEnv } from '@degen/config';
import { getNetwork } from './config.ts';
import { WalletError } from './errors.ts';

export type SuggestableWallet = 'keplr' | 'leap';

interface SuggestTarget {
  experimentalSuggestChain(info: unknown): Promise<void>;
}

const LABEL: Record<SuggestableWallet, string> = { keplr: 'Keplr', leap: 'Leap' };

/** Keplr-compatible chain info of an environment, exactly what `/chain-info.json` serves. */
export function suggestChainInfo(env: DegenEnv = getEnv()) {
  return getNetwork(env).chainInfo;
}

/**
 * Adds the network to Keplr or Leap. Resolves once the wallet accepted; throws WalletError
 * `NOT_INSTALLED` or `REJECTED` (user closed the prompt, or the wallet refused the chain info).
 */
export async function suggestChain(
  kind: SuggestableWallet,
  env: DegenEnv = getEnv(),
  target: SuggestTarget | undefined = (globalThis as Record<string, unknown>)[kind] as
    SuggestTarget | undefined,
): Promise<{ chainId: string }> {
  if (!target || typeof target.experimentalSuggestChain !== 'function')
    throw new WalletError('NOT_INSTALLED', `${LABEL[kind]} is not installed`);
  const info = suggestChainInfo(env);
  try {
    await target.experimentalSuggestChain(info);
  } catch (e) {
    throw new WalletError(
      'REJECTED',
      `${LABEL[kind]} did not add the network: ${(e as Error)?.message || 'rejected'}`,
      { cause: e },
    );
  }
  return { chainId: info.chainId };
}

/** Which suggest-capable extensions are injected right now. */
export function injectedSuggestWallets(): SuggestableWallet[] {
  const w = globalThis as Record<string, unknown>;
  return (['keplr', 'leap'] as const).filter(
    (k) => typeof (w[k] as SuggestTarget | undefined)?.experimentalSuggestChain === 'function',
  );
}
