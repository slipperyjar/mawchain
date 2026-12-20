/**
 * Trading on the curve (P11 §3): the shared TradePanel with quotes from `math.curve` on the live
 * curve state (WS `token:{ta}`), and a direct `getCurve` re-check right before signing: a curve
 * that completed or moved past the user's `min_out` is refused before any gas is spent.
 * After graduation the panel becomes deep links to Swap, Terminal and the pool.
 */
import { DENOM } from '@degen/config';
import { useBalance, useDegen, useSendTx, useWallet } from '@degen/react';
import { TxError, links, msgs } from '@degen/sdk';
import type { TokenWithStats } from '@degen/types';
import {
  StencilLabel,
  TradePanel,
  formatAmount,
  txToast,
  type TradeQuote,
  type TradeQuoteRequest,
  type TradeSide,
  type TradeSubmitRequest,
} from '@degen/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { chainCurveKey, type ChainCurve } from '../../hooks/useChainCurve';
import { useLaunchParams } from '../../hooks/useChainParams';
import { liveCurveOf, quoteCurveTrade, recheckOnChain, type LiveCurve } from '../../lib/curve';
import { errorLine, humanizeError } from '../../lib/errors';
import { useSettings } from '../../state/settings';
import { useUi } from '../../state/ui';
import { LinkButton } from '../LinkButton';
import { Stamp } from '../Stamp';

/** Live curve for quotes: indexer stats (every block) with the chain's fixed initial_real_token. */
export function liveCurveFor(token: TokenWithStats, chain: ChainCurve | null): LiveCurve | null {
  if (!chain) return null;
  const s = token.stats.curve;
  return s ? liveCurveOf(s, chain.initialRealToken) : { ...chain };
}

export function TradeBox({
  token,
  chain,
  defaultSide,
}: {
  token: TokenWithStats;
  chain: ChainCurve | null;
  defaultSide?: TradeSide;
}) {
  const { client } = useDegen();
  const wallet = useWallet();
  const qc = useQueryClient();
  const { balance: quoteBalance } = useBalance();
  const { balance: tokenBalance } = useBalance(token.denom);
  const { params } = useLaunchParams();
  const { presets, setPresets, slippageBps, setSlippage } = useSettings();
  const openConnect = useUi((s) => s.openConnect);
  const tx = useSendTx();
  const ta = token.ta as string;
  const live = liveCurveFor(token, chain);

  const onQuote = useCallback(
    async (req: TradeQuoteRequest): Promise<TradeQuote> => {
      if (!live || !params) throw new Error('Curve is still loading');
      try {
        return quoteCurveTrade(live, req.side, req.amountIn, params.curve, req.slippageBps);
      } catch (e) {
        throw new Error(errorLine(e), { cause: e });
      }
    },
    [live, params],
  );

  const onSubmit = useCallback(
    async (req: TradeSubmitRequest) => {
      if (!wallet.address || !params) return;
      const verb = req.side === 'buy' ? 'Buying' : 'Selling';
      const t = txToast.pending({ description: `${verb} $${token.symbol}` });
      try {
        const fresh = await client.getCurve(ta);
        if (!fresh) throw new Error('This coin has no curve on chain');
        const check = recheckOnChain(
          { ...fresh.curve },
          req.side,
          req.amountIn,
          req.minOut,
          params.curve,
        );
        if (!check.ok) {
          const out = req.side === 'buy' ? token.decimals : DENOM.exponent;
          const unit = req.side === 'buy' ? `$${token.symbol}` : DENOM.display;
          t.failed(
            check.reason === 'complete'
              ? { title: 'Coin graduated', hint: 'Trading moved to the Swap pool' }
              : {
                  title: 'Price moved',
                  hint: `You would get ${formatAmount(check.quote?.expectedOut ?? '0', out)} ${unit}, below your minimum ${formatAmount(req.minOut, out)}. Retry or raise slippage`,
                },
          );
          return;
        }
        const msg =
          req.side === 'buy'
            ? msgs.launchpad.buy({
                buyer: wallet.address,
                ta,
                quoteIn: req.amountIn,
                minTokensOut: req.minOut,
              })
            : msgs.launchpad.sell({
                seller: wallet.address,
                ta,
                tokensIn: req.amountIn,
                minQuoteOut: req.minOut,
              });
        const r = await tx.send([msg], check.quote.completes ? { gasHint: 'graduation' } : {});
        t.confirmed({ height: r.height ?? 0, hash: r.txHash });
        void qc.invalidateQueries({ queryKey: chainCurveKey(ta) });
      } catch (e) {
        t.failed({ ...humanizeError(e), hash: e instanceof TxError ? e.txHash : null });
      }
    },
    [wallet.address, params, client, ta, token.symbol, token.decimals, tx, qc],
  );

  return (
    <TradePanel
      token={token}
      connected={wallet.address !== null}
      onConnect={openConnect}
      balances={{
        quote: wallet.address ? quoteBalance : null,
        token: wallet.address ? tokenBalance : null,
      }}
      onQuote={onQuote}
      onSubmit={onSubmit}
      slippageBps={slippageBps}
      onSlippageChange={setSlippage}
      presets={presets}
      onPresetsChange={setPresets}
      curveOnly
      swapHref={links().token(ta).swap}
      defaultSide={defaultSide}
      disabledReason={!chain || !params ? 'Loading curve…' : null}
    />
  );
}

/** "Graduated → Trade on Swap / Terminal" with the pool link (P11 §3). */
export function GraduatedPanel({
  ta,
  poolId,
  justGraduated,
}: {
  ta: string;
  poolId: number | null;
  justGraduated: boolean;
}) {
  const l = links();
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <StencilLabel tone="bone">GRADUATED</StencilLabel>
        {justGraduated && <Stamp tone="bone">GRADUATED</Stamp>}
      </div>
      <p className="m-0 text-14 text-bone-dim">
        The curve sold out. Liquidity moved into a Swap pool, so trading continues there.
      </p>
      <LinkButton href={l.token(ta).swap} variant="primary" size="lg" block>
        Trade on Swap
      </LinkButton>
      <LinkButton href={l.trade.token(ta)} size="lg" block>
        Open in Terminal
      </LinkButton>
      {poolId !== null && (
        <a className="text-13" href={l.swap.pool(poolId)}>
          Pool #{poolId}
        </a>
      )}
    </div>
  );
}
