/**
 * x/bridge params of the stand's genesis (proto JSON for `degend genesis set-bridge-params`): the
 * three attesters, threshold 2, the guardian, the local networks and assets of bridge.json. The
 * ETH daily window is shrunk so the limit scenarios run in minutes, not days (`STAND_ETH_DAILY`).
 */
import { bridgeNetwork } from '@degen/config';
import { ATTESTERS, GUARDIAN, THRESHOLD } from './keys.ts';

/** 0.3 ETH: a 0.1 deposit and a 0.05 withdrawal fit, a 0.2 deposit then queues. */
export const STAND_ETH_DAILY = 300_000_000_000_000_000n;

export interface ParamsJson {
  attesters: Array<{ operator: string; evm_signer: string; solana_signer: string }>;
  threshold: number;
  guardian: string;
  paused: boolean;
  chains: Array<{
    id: string;
    kind: 'CHAIN_KIND_EVM' | 'CHAIN_KIND_SOLANA';
    confirmations: number;
    enabled: boolean;
    evm_chain_id: string;
    bridge_address: string;
  }>;
  assets: Array<{
    origin_chain: string;
    origin_address: string;
    ta: string;
    symbol: string;
    name: string;
    decimals: number;
    min_amount: string;
    max_per_tx: string;
    daily_limit: string;
    enabled: boolean;
  }>;
}

export function standParams(): ParamsJson {
  const net = bridgeNetwork('local');
  return {
    attesters: ATTESTERS.map((a) => ({
      operator: a.operator,
      evm_signer: a.evmSigner,
      solana_signer: a.solanaSigner,
    })),
    threshold: THRESHOLD,
    guardian: GUARDIAN.address,
    paused: false,
    chains: net.chains.map((c) => {
      if (!c.bridgeAddress) throw new Error(`${c.id}: bridge.json has no local bridgeAddress`);
      return {
        id: c.id,
        kind: c.kind === 'evm' ? 'CHAIN_KIND_EVM' : 'CHAIN_KIND_SOLANA',
        confirmations: c.confirmations,
        enabled: true,
        evm_chain_id: String(c.evmChainId ?? 0),
        bridge_address: c.bridgeAddress,
      };
    }),
    assets: net.assets.map((a) => {
      const eth = a.chain === 'evm-local' && a.symbol === 'ETH';
      return {
        origin_chain: a.chain,
        origin_address: a.address,
        ta: '',
        symbol: a.symbol,
        name: a.name,
        decimals: a.decimals,
        min_amount: a.minAmount,
        max_per_tx:
          eth && BigInt(a.maxPerTx) > STAND_ETH_DAILY ? STAND_ETH_DAILY.toString() : a.maxPerTx,
        daily_limit: eth ? STAND_ETH_DAILY.toString() : a.dailyLimit,
        enabled: true,
      };
    }),
  };
}
