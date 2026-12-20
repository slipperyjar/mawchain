import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { createRuntimeBackend, UI_PORT, type PortLike } from '@degen/wallet-core/extension';
import { WalletApp } from '@degen/wallet-core/ui';
import { extensionPlatform } from './platform.ts';
import './styles.css';

/** Mounts the wallet UI in an extension page; the engine itself runs in the service worker. */
export function mount(kind: 'popup' | 'window'): void {
  const isTab = new URLSearchParams(location.search).get('view') === 'tab';
  document.documentElement.dataset.surface = kind === 'window' ? 'window' : isTab ? 'tab' : 'popup';
  const backend = createRuntimeBackend(
    () => browser.runtime.connect({ name: UI_PORT }) as unknown as PortLike,
  );
  window.addEventListener('pagehide', () => backend.close());
  const el = document.getElementById('root');
  if (!el) return;
  createRoot(el).render(
    <StrictMode>
      {kind === 'popup' ? (
        <WalletApp backend={backend} platform={extensionPlatform('popup')} history="hash" />
      ) : (
        <WalletApp backend={backend} platform={extensionPlatform('window')} mode="requests" />
      )}
    </StrictMode>,
  );
}
