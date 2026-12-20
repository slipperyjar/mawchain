import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { detectWallets, type ConnectOptions, type WalletKind } from '@degen/sdk';
import type { Coin } from '@degen/sdk';
import type { Address } from '@degen/types';
import { useDegen, useWalletState } from '../context.tsx';
import { degenKeys } from '../keys.ts';
import { useChannel } from '../useChannel.ts';
import { useName } from './names.ts';

/** Invalidates balances, portfolio and activity of an address when its `wallet:{addr}` channel fires. */
function useWalletInvalidation(address: Address | null | undefined) {
  const qc = useQueryClient();
  useChannel(address ? `wallet:${address}` : null, () => {
    if (!address) return;
    void qc.invalidateQueries({ queryKey: degenKeys.balancesOf(address) });
    void qc.invalidateQueries({ queryKey: degenKeys.balances(address) });
    void qc.invalidateQueries({ queryKey: degenKeys.portfolio(address) });
  });
}

/** Balance of one denom (default: DEGEN) for an address (default: the connected wallet). */
export function useBalance(denom?: string, address?: Address | null) {
  const { client, network } = useDegen();
  const wallet = useWalletState();
  const addr = address === undefined ? (wallet.account?.address ?? null) : address;
  const d = denom ?? network.denom.base;
  useWalletInvalidation(addr);
  const query = useQuery({
    queryKey: degenKeys.balance(addr ?? '', d),
    queryFn: () => client.getBalance(addr as Address, d),
    enabled: !!addr,
    staleTime: 5_000,
  });
  return { ...query, balance: query.data ?? null };
}

/** All balances of an address (default: the connected wallet). */
export function useBalances(address?: Address | null) {
  const { client } = useDegen();
  const wallet = useWalletState();
  const addr = address === undefined ? (wallet.account?.address ?? null) : address;
  useWalletInvalidation(addr);
  const query = useQuery({
    queryKey: degenKeys.balances(addr ?? ''),
    queryFn: (): Promise<Coin[]> => client.getBalances(addr as Address),
    enabled: !!addr,
    staleTime: 5_000,
  });
  return { ...query, balances: query.data ?? [] };
}

/**
 * The connected wallet: connect/disconnect, account, primary name and DEGEN balance, plus the
 * wallets found in this browser (for the connect modal).
 */
export function useWallet() {
  const { wallet } = useDegen();
  const state = useWalletState();
  const address = state.account?.address ?? null;
  const { name } = useName(address);
  const { balance } = useBalance(undefined, address);
  const [available, setAvailable] = useState<WalletKind[]>([]);
  useEffect(() => {
    let live = true;
    void detectWallets().then((k) => live && setAvailable(k));
    return () => {
      live = false;
    };
  }, []);
  const connect = useCallback(
    (kind: WalletKind, opts?: Omit<ConnectOptions, 'client'>) => wallet.connect(kind, opts),
    [wallet],
  );
  const disconnect = useCallback(() => wallet.disconnect(), [wallet]);
  return {
    status: state.status,
    kind: state.kind,
    account: state.account,
    address,
    name: name ?? state.account?.name ?? null,
    balance,
    signer: state.signer,
    error: state.error,
    available,
    connect,
    disconnect,
  };
}
