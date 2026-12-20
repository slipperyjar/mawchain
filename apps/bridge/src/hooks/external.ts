/**
 * External wallets (EVM over EIP-6963, Solana over the Wallet Standard): discovery, the connected
 * account of each family, silent reconnect of the last wallet on reload. Keys stay in the wallets;
 * the app only keeps the wallet's id in localStorage (`degen:bridge:wallets`).
 */
import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { Address } from 'viem';
import type { WalletAccount } from '@wallet-standard/base';
import { EvmDiscovery, evmAccount, evmConnect, type EvmWallet } from '../lib/evm.ts';
import {
  SolanaDiscovery,
  onSolanaChange,
  solanaConnect,
  solanaDisconnect,
  type SolanaWallet,
} from '../lib/solana.ts';

export const WALLETS_KEY = 'degen:bridge:wallets';

export interface ExternalState {
  evm: { wallet: EvmWallet; address: Address } | null;
  solana: { wallet: SolanaWallet; account: WalletAccount; address: string } | null;
  connecting: 'evm' | 'solana' | null;
}

export const useExternal = create<ExternalState>(() => ({
  evm: null,
  solana: null,
  connecting: null,
}));

const evmDiscovery = typeof window === 'undefined' ? null : new EvmDiscovery(window);
const solanaDiscovery = typeof window === 'undefined' ? null : new SolanaDiscovery();
const none = () => () => undefined;
const empty: never[] = [];

export function useEvmWallets(): EvmWallet[] {
  return useSyncExternalStore(
    evmDiscovery?.subscribe ?? none,
    evmDiscovery?.list ?? (() => empty),
    () => empty,
  );
}

export function useSolanaWallets(): SolanaWallet[] {
  return useSyncExternalStore(
    solanaDiscovery?.subscribe ?? none,
    solanaDiscovery?.list ?? (() => empty),
    () => empty,
  );
}

interface Remembered {
  evm?: string;
  solana?: string;
}

function remembered(): Remembered {
  try {
    const v = JSON.parse(localStorage.getItem(WALLETS_KEY) ?? '{}') as unknown;
    if (!v || typeof v !== 'object') return {};
    const o = v as Record<string, unknown>;
    return {
      ...(typeof o.evm === 'string' ? { evm: o.evm.slice(0, 64) } : {}),
      ...(typeof o.solana === 'string' ? { solana: o.solana.slice(0, 64) } : {}),
    };
  } catch {
    return {};
  }
}

function remember(patch: Remembered & { clear?: 'evm' | 'solana' }): void {
  const next: Remembered = { ...remembered(), ...patch };
  const evm = patch.clear === 'evm' ? undefined : next.evm;
  const solana = patch.clear === 'solana' ? undefined : next.solana;
  try {
    localStorage.setItem(WALLETS_KEY, JSON.stringify({ evm, solana }));
  } catch {
    // storage blocked: reconnect by hand next time
  }
}

let evmUnsub: (() => void) | null = null;
let solanaUnsub: (() => void) | null = null;

function watchEvm(w: EvmWallet): void {
  evmUnsub?.();
  const onAccounts = (accounts: unknown) => {
    const first = Array.isArray(accounts) ? accounts[0] : null;
    if (typeof first !== 'string') {
      useExternal.setState({ evm: null });
      return;
    }
    void evmAccount(w).then((address) =>
      useExternal.setState({ evm: address ? { wallet: w, address } : null }),
    );
  };
  w.provider.on?.('accountsChanged', onAccounts);
  evmUnsub = () => w.provider.removeListener?.('accountsChanged', onAccounts);
}

export async function connectEvm(w: EvmWallet): Promise<void> {
  useExternal.setState({ connecting: 'evm' });
  try {
    const address = await evmConnect(w);
    useExternal.setState({ evm: { wallet: w, address } });
    remember({ evm: w.id });
    watchEvm(w);
  } finally {
    useExternal.setState({ connecting: null });
  }
}

export function disconnectEvm(): void {
  evmUnsub?.();
  evmUnsub = null;
  useExternal.setState({ evm: null });
  remember({ clear: 'evm' });
}

function setSolana(w: SolanaWallet, account: WalletAccount | null): void {
  useExternal.setState({
    solana: account ? { wallet: w, account, address: account.address } : null,
  });
}

function watchSolana(w: SolanaWallet): void {
  solanaUnsub?.();
  solanaUnsub = onSolanaChange(w, () => {
    const account =
      w.wallet.accounts.find((a) => a.chains.some((c) => c.startsWith('solana:'))) ?? null;
    setSolana(w, account);
  });
}

export async function connectSolana(w: SolanaWallet): Promise<void> {
  useExternal.setState({ connecting: 'solana' });
  try {
    const account = await solanaConnect(w);
    if (!account) throw new Error('The wallet returned no Solana account');
    setSolana(w, account);
    remember({ solana: w.id });
    watchSolana(w);
  } finally {
    useExternal.setState({ connecting: null });
  }
}

export async function disconnectSolana(): Promise<void> {
  const cur = useExternal.getState().solana;
  solanaUnsub?.();
  solanaUnsub = null;
  useExternal.setState({ solana: null });
  remember({ clear: 'solana' });
  if (cur) await solanaDisconnect(cur.wallet).catch(() => undefined);
}

/**
 * Silent reconnect of the remembered wallets once they are discovered: EVM through `eth_accounts`
 * (no prompt), Solana through `connect({ silent: true })`. Failures leave the wallet disconnected.
 */
export function startAutoReconnect(): () => void {
  if (!evmDiscovery || !solanaDiscovery) return () => undefined;
  const want = remembered();
  let evmDone = !want.evm;
  let solanaDone = !want.solana;
  const tryEvm = () => {
    if (evmDone) return;
    const w = evmDiscovery.list().find((x) => x.id === want.evm);
    if (!w) return;
    evmDone = true;
    void evmAccount(w)
      .then((address) => {
        if (!address) return;
        useExternal.setState({ evm: { wallet: w, address } });
        watchEvm(w);
      })
      .catch(() => undefined);
  };
  const trySolana = () => {
    if (solanaDone) return;
    const w = solanaDiscovery.list().find((x) => x.id === want.solana);
    if (!w) return;
    solanaDone = true;
    void solanaConnect(w, true)
      .then((account) => {
        if (!account) return;
        setSolana(w, account);
        watchSolana(w);
      })
      .catch(() => undefined);
  };
  const a = evmDiscovery.subscribe(tryEvm);
  const b = solanaDiscovery.subscribe(trySolana);
  tryEvm();
  trySolana();
  return () => {
    a();
    b();
  };
}
