/**
 * Shared state of the wallet screens: the backend (engine in the page or a proxy to the
 * extension's service worker), its latest view, and what the host platform can do.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AccountView, WalletBackend, WalletView } from '../backend.ts';

/** `web` = wallet.{DOMAIN} tab, `popup` = extension toolbar popup, `window` = request window. */
export type WalletVariant = 'web' | 'popup' | 'window';

export interface WalletPlatform {
  variant: WalletVariant;
  /** The web wallet keeps the vault in this browser profile: show the extension warning. */
  browserWallet: boolean;
  /** Camera QR scanning in Send (web only). */
  canScanQr: boolean;
  /** Opens an external page in a new tab. */
  openUrl(url: string): void;
  /**
   * Extension only: asks Chrome for access to a custom node origin before it is saved
   * (`optional_host_permissions`). Resolves false when the user declines.
   */
  requestHostAccess?(origins: string[]): Promise<boolean>;
  /** Extension popup: opens the same UI in a full tab. */
  expand?(): void;
  /** Request window: closes the window once the queue is empty. */
  close?(): void;
}

export interface WalletUiValue {
  backend: WalletBackend;
  view: WalletView;
  platform: WalletPlatform;
}

const Ctx = createContext<WalletUiValue | null>(null);

export function WalletUiProvider({
  value,
  children,
}: {
  value: WalletUiValue;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWalletUi(): WalletUiValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWalletUi must be used inside <WalletApp>');
  return v;
}

export const useBackend = (): WalletBackend => useWalletUi().backend;
export const useView = (): WalletView => useWalletUi().view;
export const usePlatform = (): WalletPlatform => useWalletUi().platform;

/** The selected account (unlocked wallets always have one). */
export function useAccount(): AccountView | null {
  const view = useView();
  return view.accounts.find((a) => a.id === view.selectedId) ?? view.accounts[0] ?? null;
}

/** Subscribes to the backend and keeps its latest view. `null` until the first state arrives. */
export function useBackendView(backend: WalletBackend): {
  view: WalletView | null;
  error: Error | null;
} {
  const [view, setView] = useState<WalletView | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let live = true;
    const off = backend.subscribe((v) => live && setView(v));
    backend
      .getState()
      .then((v) => live && setView((prev) => prev ?? v))
      .catch((e: unknown) => live && setError(e instanceof Error ? e : new Error(String(e))));
    return () => {
      live = false;
      off();
    };
  }, [backend]);
  return { view, error };
}

/** Pushes the auto-lock deadline forward on user input (at most every 20 s). */
export function useActivityTouch(backend: WalletBackend, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let last = 0;
    const onInput = () => {
      const now = Date.now();
      if (now - last < 20_000) return;
      last = now;
      void backend.touch().catch(() => undefined);
    };
    window.addEventListener('pointerdown', onInput, { passive: true });
    window.addEventListener('keydown', onInput);
    return () => {
      window.removeEventListener('pointerdown', onInput);
      window.removeEventListener('keydown', onInput);
    };
  }, [backend, enabled]);
}

/** Error text for the screens: the message of an Error, or a generic line. */
export function errorText(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (e && typeof e === 'object' && 'message' in e && typeof e.message === 'string')
    return e.message;
  return 'Something went wrong. Try again.';
}
