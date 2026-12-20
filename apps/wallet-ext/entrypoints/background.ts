/**
 * Service worker: the only place the decrypted key lives (in memory; sealed in storage.session
 * across worker restarts). Routes provider ports (pages) and UI ports (popup, approval window).
 */
import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { WalletEngine, fetchRemoteBlocklist } from '@degen/wallet-core';
import {
  AUTO_LOCK_ALARM,
  AlarmScheduler,
  ChromeStorageStore,
  IndexedDbKeyHolder,
  ProviderHost,
  SealedSessionStore,
  UI_PORT,
  serveUiPort,
  type PortLike,
  type StorageAreaLike,
} from '@degen/wallet-core/extension';
import { PROVIDER_PORT } from '@degen/wallet-core/provider';
import { ApprovalWindow } from '../src/approval-window.ts';
import { isExtensionPage } from '../src/sender.ts';

/** Requests younger than this survive the approval window closing (it may not have shown them). */
const RECENT_REQUEST_MS = 1_500;

export default defineBackground({
  type: 'module',
  main() {
    const approval = new ApprovalWindow(browser.windows, browser.runtime.getURL('/approval.html'));
    let host: ProviderHost | null = null;
    const engine = new WalletEngine({
      store: new ChromeStorageStore(browser.storage.local as unknown as StorageAreaLike),
      session: new SealedSessionStore(
        browser.storage.session as unknown as StorageAreaLike,
        new IndexedDbKeyHolder(),
      ),
      scheduler: new AlarmScheduler(browser.alarms),
      fetchBlocklist: () => fetchRemoteBlocklist(),
      onProviderEvent: (event, payload, origins) => host?.emit(event, payload, origins),
      onRequest: () => void approval.open(),
    });
    host = new ProviderHost(engine);

    // Closing the approval window answers the requests it showed with 4001. A request that came in
    // while the window was closing itself (empty queue) gets a new window instead.
    approval.onClosed(() => void closeQueue());
    const closeQueue = async () => {
      const view = await engine.getState();
      const cutoff = Date.now() - RECENT_REQUEST_MS;
      let fresh = 0;
      for (const r of view.requests) {
        if (r.createdAt <= cutoff) await engine.rejectRequest(r.id).catch(() => undefined);
        else fresh += 1;
      }
      if (fresh > 0) await approval.open();
    };

    browser.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === AUTO_LOCK_ALARM) void engine.checkAutoLock();
    });

    browser.runtime.onConnect.addListener((raw) => {
      const port = raw as unknown as PortLike;
      if (port.name === PROVIDER_PORT) {
        host?.attach(port);
      } else if (
        port.name === UI_PORT &&
        isExtensionPage(port.sender, browser.runtime.id, browser.runtime.getURL('/'))
      ) {
        serveUiPort(port, engine);
      } else {
        port.disconnect();
      }
    });
  },
});
