import type { PortSender } from '@degen/wallet-core/extension';

/** A UI port must come from one of this extension's own pages (popup, tab, approval window). */
export function isExtensionPage(
  sender: PortSender | undefined,
  extensionId: string,
  baseUrl: string,
): boolean {
  if (!sender || sender.id !== extensionId || !sender.url) return false;
  const base = new URL(baseUrl).origin;
  try {
    return (
      new URL(sender.url).origin === base && (sender.origin === undefined || sender.origin === base)
    );
  } catch {
    return false;
  }
}
