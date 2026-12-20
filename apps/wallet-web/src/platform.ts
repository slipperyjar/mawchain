import type { WalletPlatform } from '@degen/wallet-core/ui';

/** What the web wallet page can do (P08 §4): QR scan, new tabs, closing its own popup. */
export function webPlatform(opts: {
  variant: 'web' | 'window';
  close?: () => void;
}): WalletPlatform {
  return {
    variant: opts.variant,
    browserWallet: true,
    canScanQr:
      opts.variant === 'web' && typeof navigator !== 'undefined' && !!navigator.mediaDevices,
    openUrl: (url) => {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    close: opts.close,
  };
}
