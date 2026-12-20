/**
 * Live module parameters read from the chain (TUNE values can change through governance):
 * x/launchpad for the curve, fees, dev buy cap and the TA suffix; x/token for the description
 * length and the image schemes the deploy form must respect.
 */
import { useDegen } from '@degen/react';
import type { CurveParams } from '@degen/sdk';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_TOKEN_RULES, type TokenRules } from '../lib/validate';

export interface LaunchParams {
  curve: CurveParams;
  createFee: string;
  requiredTaSuffix: string;
}

export function useLaunchParams() {
  const { client } = useDegen();
  const q = useQuery({
    queryKey: ['pump', 'launchpad-params', client.network.chainId],
    queryFn: async (): Promise<LaunchParams> => {
      const p = await client.getLaunchpadParams();
      return {
        curve: {
          totalSupply: p.totalSupply,
          initialVirtualToken: p.initialVirtualToken,
          initialRealToken: p.initialRealToken,
          initialVirtualQuote: p.initialVirtualQuote,
          tradeFeeBps: p.tradeFeeBps,
          protocolShareBps: p.protocolShareBps,
          creatorShareBps: p.creatorShareBps,
          graduationFee: p.graduationFee?.amount ?? '0',
          maxDevBuyBps: p.maxDevBuyBps,
        },
        createFee: p.createFee?.amount ?? '0',
        requiredTaSuffix: p.requiredTaSuffix,
      };
    },
    staleTime: 60_000,
  });
  return { ...q, params: q.data ?? null };
}

export function useTokenRules() {
  const { client } = useDegen();
  const q = useQuery({
    queryKey: ['pump', 'token-params', client.network.chainId],
    queryFn: async (): Promise<TokenRules> => {
      const p = await client.getTokenParams();
      return {
        maxDescriptionLen: Number(p.maxDescriptionLen) || DEFAULT_TOKEN_RULES.maxDescriptionLen,
        imageSchemes: p.allowedImageSchemes.length
          ? p.allowedImageSchemes
          : DEFAULT_TOKEN_RULES.imageSchemes,
      };
    },
    staleTime: 60_000,
  });
  return { ...q, rules: q.data ?? DEFAULT_TOKEN_RULES };
}
