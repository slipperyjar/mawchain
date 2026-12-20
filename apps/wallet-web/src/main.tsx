/**
 * Degen Wallet (web), `wallet.{DOMAIN}` (P08 §4). The engine runs in this page: the encrypted vault
 * lives in IndexedDB and the decrypted key only in memory, so a reload locks the wallet.
 * `/connect?origin=…` is the popup provider for dApps without the extension.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BRAND } from '@degen/config';
import {
  MemoryStore,
  WalletEngine,
  fetchRemoteBlocklist,
  type KeyValueStore,
} from '@degen/wallet-core';
import { IndexedDbStore } from '@degen/wallet-core/stores/indexeddb';
import { WalletApp } from '@degen/wallet-core/ui';
import { createPopupBridge, parseConnectOrigin } from '@degen/wallet-core/web';
import { ConnectIdle, ConnectError } from './connect.tsx';
import { webPlatform } from './platform.ts';
import './app.css';

const DB_NAME = 'degen-wallet';

function openStore(): KeyValueStore {
  try {
    return new IndexedDbStore(DB_NAME);
  } catch {
    // Private mode without IndexedDB: the wallet works until the tab closes.
    return new MemoryStore();
  }
}

const isConnect = location.pathname.replace(/\/+$/, '') === '/connect';
const origin = isConnect ? parseConnectOrigin(location.search) : null;
const bridge = origin ? createPopupBridge({ origin }) : null;

const engine = new WalletEngine({
  store: openStore(),
  fetchBlocklist: () => fetchRemoteBlocklist(),
  onProviderEvent: bridge
    ? (event, payload, origins) => bridge.emit(event, payload, origins)
    : undefined,
});

document.title = isConnect ? `Connect · ${BRAND.short} Wallet` : `${BRAND.short} Wallet`;

const root = document.getElementById('root');
if (root) {
  let app;
  if (isConnect) {
    const started = origin && bridge ? bridge.start(engine) : false;
    app =
      origin && started ? (
        <WalletApp
          backend={engine}
          platform={webPlatform({ variant: 'window', close: () => window.close() })}
          mode="requests"
          requestOrigin={origin}
          idle={<ConnectIdle origin={origin} />}
        />
      ) : (
        <ConnectError reason={origin ? 'no-opener' : 'bad-origin'} />
      );
  } else {
    app = (
      <WalletApp backend={engine} platform={webPlatform({ variant: 'web' })} history="browser" />
    );
  }
  createRoot(root).render(<StrictMode>{app}</StrictMode>);
}
