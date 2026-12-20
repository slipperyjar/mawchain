/**
 * Isolated-world relay: page `postMessage` (source, origin and channel checked) ⇄ background Port.
 */
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { startContentRelay } from '@degen/wallet-core/content';
import type { PortLike } from '@degen/wallet-core/extension';
import { PROVIDER_PORT } from '@degen/wallet-core/provider';
import { CONTENT_MATCHES } from '../src/manifest.ts';

export default defineContentScript({
  matches: CONTENT_MATCHES,
  runAt: 'document_start',
  allFrames: false,
  main() {
    startContentRelay({
      connect: () => browser.runtime.connect({ name: PROVIDER_PORT }) as unknown as PortLike,
    });
  },
});
