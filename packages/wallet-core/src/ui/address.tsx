/**
 * The two spellings of a wallet address (02 §8.1): `maw1…` and the 22-emoji form. Every place the
 * wallet shows the user's own address shows both, each with its own copy button; QR codes, links
 * and everything the wallet signs keep `maw1…`.
 */
import { useMemo } from 'react';
import { Copy } from 'lucide-react';
import { addressKind, toEmojiAddress } from '@degen/sdk';
import {
  Button,
  CopyButton,
  EmojiAddress,
  cn,
  copyText,
  playSound,
  shortAddress,
  toast,
} from '@degen/ui';

/** The emoji form of an account address, or null for anything that has none (TA, valoper, junk). */
export function emojiOf(address: string | null | undefined): string | null {
  if (!address || addressKind(address) !== 'account') return null;
  try {
    return toEmojiAddress(address);
  } catch {
    return null;
  }
}

export function useEmojiAddress(address: string | null | undefined): string | null {
  return useMemo(() => emojiOf(address), [address]);
}

/** The leading `maw1…` of a decoded address field ("maw1… (anon.degen)" → "maw1…"). */
export function leadingAddress(value: string): string {
  return /^\S+/.exec(value.trim())?.[0] ?? '';
}

/** A labelled pill that copies a value and confirms with a toast (larger target than the icon). */
export function CopyPill({
  value,
  label,
  toastText,
  testId,
}: {
  value: string;
  label: string;
  toastText: string;
  testId?: string;
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      icon={<Copy size={14} strokeWidth={1.5} />}
      onClick={() =>
        void copyText(value).then((ok) => {
          if (!ok) {
            toast.error('Copy failed', { description: 'Select the text and copy it manually.' });
            return;
          }
          playSound('tick');
          toast.success(toastText, { duration: 1600 });
        })
      }
      data-testid={testId}
    >
      {label}
    </Button>
  );
}

/**
 * Both spellings of the user's own address in full, for Receive and "Your address": `maw1…` in
 * mono, then the emoji grid, each with a copy pill.
 */
export function AddressSpellings({ address, testId }: { address: string; testId?: string }) {
  const emoji = useEmojiAddress(address);
  return (
    <div className="wl-spell" data-testid={testId}>
      <section className="wl-spell__part" aria-label="Wallet address">
        <div className="wl-spell__head">
          <span className="wl-label">Wallet address</span>
          <CopyPill value={address} label="Copy" toastText="Address copied" testId="copy-address" />
        </div>
        <p className="wl-address dg-mono" data-testid="account-address">
          {address}
        </p>
      </section>
      {emoji && (
        <section className="wl-spell__part" aria-label="Emoji address">
          <div className="wl-spell__head">
            <span className="wl-label">Emoji address</span>
            <CopyPill
              value={emoji}
              label="Copy emoji"
              toastText="Emoji address copied"
              testId="copy-emoji"
            />
          </div>
          <EmojiAddress emoji={emoji} display="grid" copy={false} data-testid="account-emoji" />
        </section>
      )}
    </div>
  );
}

/** Compact pair for rows and the balance card: `maw1qz…k3d` and `🐙🍕🚀🌵…`, each copyable. */
export function AddressPair({
  address,
  className,
  testId,
}: {
  address: string;
  className?: string;
  testId?: string;
}) {
  const emoji = useEmojiAddress(address);
  return (
    <span className={cn('wl-pair', className)} data-testid={testId}>
      <span className="wl-pair__item">
        <span className="dg-mono wl-pair__addr" title={address}>
          {shortAddress(address)}
        </span>
        <CopyButton value={address} label="Copy address" toastText="Address copied" />
      </span>
      {emoji && <EmojiAddress emoji={emoji} display="short" className="wl-pair__item" />}
    </span>
  );
}
