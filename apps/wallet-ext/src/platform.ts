import { browser } from 'wxt/browser';
import type { WalletPlatform } from '@degen/wallet-core/ui';

/**
 * What extension pages can do: open tabs, ask for a custom node's host, expand, close.
 * `popup.html?view=tab` ("Expand") is the same wallet with the full-width layout of the web wallet.
 */
export function extensionPlatform(variant: 'popup' | 'window'): WalletPlatform {
  const isTab = new URLSearchParams(location.search).get('view') === 'tab';
  return {
    variant: variant === 'popup' && isTab ? 'web' : variant,
    browserWallet: false,
    canScanQr: false,
    openUrl: (url) => {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    requestHostAccess: (origins) => browser.permissions.request({ origins }),
    expand:
      variant === 'popup' && !isTab
        ? () => {
            window.open(browser.runtime.getURL('/popup.html?view=tab'), '_blank');
            window.close();
          }
        : undefined,
    close: variant === 'window' ? () => window.close() : undefined,
  };
}
