/**
 * `window.degen` in the page's main world (02 §5). Holds no secrets: every call is relayed to the
 * background through the isolated content script, which asks the user.
 */
import { defineContentScript } from 'wxt/utils/define-content-script';
import { announceProvider, createProvider, windowTransport } from '@degen/wallet-core/inpage';
import { CONTENT_MATCHES } from '../src/manifest.ts';

export default defineContentScript({
  matches: CONTENT_MATCHES,
  world: 'MAIN',
  runAt: 'document_start',
  allFrames: false,
  main() {
    announceProvider(createProvider(windowTransport(window), __WALLET_VERSION__), window);
  },
});
