/**
 * The bridge form controller: direction, network, asset, amount and recipient, derived checks,
 * the CTA state and `submit`. A deposit is sent by the external wallet straight to the bridge
 * contract or program; a withdrawal is `MsgBridgeOut` signed by the Degen wallet (memo
 * `degen:app=bridge;v=1` from the provider). Either way the result is a tracker id.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { msgs } from '@degen/sdk';
import { looksLikeName, sanitizeAmountTyping } from '@degen/sdk/core';
import { useBalance, useNetworkStatus, useResolve, useSendTx, useWallet } from '@degen/react';
import {
  checkAmount,
  checkRecipient,
  maxAmount,
  type AmountCheck,
  type RecipientCheck,
} from '../lib/form.ts';
import type { BridgeIntent } from '../lib/deeplink.ts';
import { etaMs } from '../lib/eta.ts';
import { evmDeposit, type EvmDepositStage } from '../lib/evm.ts';
import { assetsOf, chainById, type AssetInfo, type Direction } from '../lib/networks.ts';
import { solanaDeposit, type SolanaDepositStage } from '../lib/solana.ts';
import { trackPath } from '../lib/track.ts';
import { useExternal } from './external.ts';
import {
  useAssetLimits,
  useBridgeParams,
  useBridgeStatus,
  useExternalBalance,
  useExternalPaused,
} from './bridge.ts';
import { recordTransfer } from './transfers.ts';

export type Stage = EvmDepositStage | SolanaDepositStage | 'broadcasting' | 'including';

export type Cta =
  | { kind: 'connect-source' }
  | { kind: 'not-deployed' }
  | { kind: 'paused' }
  | { kind: 'asset-off' }
  | { kind: 'enter-amount' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'need-gas' }
  | { kind: 'ready' }
  | { kind: 'busy'; stage: Stage | null };

export const STAGE_TEXT: Record<Stage, string> = {
  switching: 'Switch the network in your wallet',
  approving: 'Approve the token in your wallet',
  depositing: 'Confirm the deposit in your wallet',
  confirming: 'Waiting for the network…',
  signing: 'Confirm in your wallet',
  sending: 'Sending…',
  broadcasting: 'Broadcasting…',
  including: 'Waiting for the block…',
};

export function useBridgeForm(intent: BridgeIntent) {
  const [dir, setDir] = useState<Direction>(intent.dir);
  const [chainId, setChainId] = useState(intent.chain);
  const [assetKey, setAssetKey] = useState<string | null>(intent.asset);
  const [amountText, setAmountText] = useState(intent.amount);
  const [recipientText, setRecipientText] = useState<string | null>(null);
  const [busy, setBusy] = useState<Stage | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const chain = chainById(chainId);
  const assets = useMemo(() => assetsOf(chainId), [chainId]);
  const asset: AssetInfo | null = assets.find((a) => a.key === assetKey) ?? assets[0] ?? null;

  // A new asset (or network) can have fewer decimals than the amount already typed: cut the
  // amount to fit instead of leaving a number the form refuses as "Enter a valid amount".
  const decimals = asset?.decimals ?? null;
  useEffect(() => {
    if (decimals === null) return;
    const fitted = sanitizeAmountTyping(amountText, decimals);
    if (fitted !== amountText) setAmountText(fitted);
  }, [decimals, amountText]);

  const degen = useWallet();
  const ext = useExternal();
  const degenAddress = degen.account?.address ?? null;
  const extAddress =
    chain?.kind === 'evm' ? (ext.evm?.address ?? null) : (ext.solana?.address ?? null);
  const sourceAddress = dir === 'in' ? extAddress : degenAddress;
  const targetAddress = dir === 'in' ? degenAddress : extAddress;

  // The recipient follows the connected wallet of the target side until the user types one.
  const recipientRaw = recipientText ?? targetAddress ?? '';
  const nameInput = dir === 'in' && looksLikeName(recipientRaw) ? recipientRaw : null;
  const resolved = useResolve(nameInput);

  const params = useBridgeParams();
  const status = useBridgeStatus();
  const net = useNetworkStatus();
  const extPaused = useExternalPaused(chain);
  const limits = useAssetLimits(asset);
  const extBalance = useExternalBalance(dir === 'in' ? chain : null, asset, sourceAddress);
  const wrapped = useBalance(
    dir === 'out' && asset ? asset.denom : undefined,
    dir === 'out' ? degenAddress : null,
  );
  const gas = useBalance(undefined, dir === 'out' ? degenAddress : null);

  const balance: bigint | null =
    dir === 'in'
      ? (extBalance.data ?? null)
      : wrapped.balance !== null
        ? BigInt(wrapped.balance)
        : null;

  const lim = limits.data ?? null;
  const amount: AmountCheck = useMemo(
    () =>
      asset
        ? checkAmount({ dir, asset, text: amountText, limits: lim, balance })
        : { ok: false, amount: null, error: null },
    [asset, dir, amountText, lim, balance],
  );

  const recipient: RecipientCheck = useMemo(() => {
    if (!chain) return { ok: false, error: 'Unknown network' };
    if (nameInput) {
      if (resolved.isLoading) return { ok: false, error: 'Resolving the name…' };
      if (!resolved.address) return { ok: false, error: 'No active name with that spelling' };
      return checkRecipient(dir, chain, resolved.address);
    }
    return checkRecipient(dir, chain, recipientRaw);
  }, [chain, dir, nameInput, recipientRaw, resolved.address, resolved.isLoading]);

  const chainCfg = params.data?.chains.find((c) => c.id === chainId) ?? null;
  const degenPaused = (status.data?.paused ?? false) || (net.status?.paused.bridge ?? false);
  const paused = degenPaused || extPaused.data === true;
  const deployed = !!chain?.bridgeAddress && (chainCfg ? chainCfg.enabled : true);

  const cta: Cta = (() => {
    if (isBusy) return { kind: 'busy', stage: busy };
    if (!deployed) return { kind: 'not-deployed' };
    if (paused) return { kind: 'paused' };
    if (!sourceAddress) return { kind: 'connect-source' };
    if (lim && !lim.enabled && dir === 'in') return { kind: 'asset-off' };
    if (!amountText.trim()) return { kind: 'enter-amount' };
    if (!amount.ok) return { kind: 'invalid', reason: amount.error ?? 'Check the amount' };
    if (!recipient.ok) return { kind: 'invalid', reason: recipient.error };
    if (dir === 'out' && gas.balance !== null && BigInt(gas.balance) === 0n)
      return { kind: 'need-gas' };
    return { kind: 'ready' };
  })();

  const tx = useSendTx();

  const submit = useCallback(async (): Promise<string> => {
    if (cta.kind !== 'ready' || !chain || !asset || !amount.ok || !recipient.ok || !sourceAddress)
      throw new Error('The form is not ready');
    setIsBusy(true);
    setBusy(null);
    try {
      let id: string;
      if (dir === 'in' && chain.kind === 'evm') {
        const w = ext.evm;
        if (!w) throw new Error('Connect an EVM wallet');
        const r = await evmDeposit(
          w.wallet,
          chain,
          asset,
          w.address,
          amount.amount,
          recipient.address,
          setBusy,
        );
        id = trackPath({ dir: 'in', chain: chain.id, tx: r.txHash, index: r.logIndex });
      } else if (dir === 'in') {
        const w = ext.solana;
        if (!w) throw new Error('Connect a Solana wallet');
        const r = await solanaDeposit(
          w.wallet,
          w.account,
          chain,
          asset,
          amount.amount,
          recipient.address,
          setBusy,
        );
        id = trackPath({ dir: 'in', chain: chain.id, tx: r.signature, index: r.eventIndex });
      } else {
        const msg = msgs.bridge.out({
          sender: sourceAddress,
          ta: asset.ta,
          amount: amount.amount,
          destChain: chain.id,
          destAddress: recipient.address,
        });
        const r = await tx.send([msg], {
          onStatus: (s) =>
            setBusy(
              s === 'signing' ? 'signing' : s === 'broadcasting' ? 'broadcasting' : 'including',
            ),
        });
        if (r.code !== 0) throw new Error(r.rawLog || 'The withdrawal failed');
        id = trackPath({ dir: 'burn', hash: r.txHash.toUpperCase() });
      }
      recordTransfer({
        id,
        dir,
        chain: chain.id,
        symbol: asset.symbol,
        decimals: asset.decimals,
        amount: amount.amount.toString(),
        recipient: recipient.address,
        createdAt: Date.now(),
        done: false,
      });
      setAmountText('');
      return id;
    } finally {
      setIsBusy(false);
      setBusy(null);
    }
  }, [cta.kind, chain, asset, amount, recipient, sourceAddress, dir, ext.evm, ext.solana, tx]);

  const flip = useCallback(() => {
    setDir((d) => (d === 'in' ? 'out' : 'in'));
    setRecipientText(null);
  }, []);

  const pickChain = useCallback((id: string) => {
    setChainId(id);
    setAssetKey(null);
    setRecipientText(null);
  }, []);

  const max = chain && asset ? maxAmount(dir, chain.kind, asset, balance, lim) : null;

  return {
    dir,
    setDir: (d: Direction) => {
      setDir(d);
      setRecipientText(null);
    },
    flip,
    chain,
    pickChain,
    assets,
    asset,
    pickAsset: setAssetKey,
    amountText,
    setAmountText,
    recipientRaw,
    recipientTyped: recipientText !== null,
    setRecipient: setRecipientText,
    resetRecipient: () => setRecipientText(null),
    resolvedName: nameInput ? resolved.name : null,
    amount,
    recipient,
    balance,
    balanceLoading: dir === 'in' ? extBalance.isLoading && !!sourceAddress : wrapped.isLoading,
    max,
    limits: lim,
    limitsLoading: limits.isLoading,
    sourceAddress,
    targetAddress,
    paused,
    degenPaused,
    deployed,
    etaMs: chain ? etaMs(dir, chain, net.status?.blockTimeMs ?? 0) : null,
    threshold: params.data?.threshold ?? null,
    attesters: params.data?.attesters.length ?? null,
    cta,
    submit,
  };
}

export type BridgeForm = ReturnType<typeof useBridgeForm>;
