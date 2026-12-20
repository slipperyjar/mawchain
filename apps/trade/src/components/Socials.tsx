/** Token social links as generic icons (no third-party logos, 03 §11); URLs are user text, checked first. */
import { AtSign, Globe, Send } from 'lucide-react';
import type { Token } from '@degen/types';
import { cn, safeHttpUrl } from '@degen/ui';

export function hasSocials(s: Token['socials']): boolean {
  return Boolean(safeHttpUrl(s.x) || safeHttpUrl(s.telegram) || safeHttpUrl(s.website));
}

export function Socials({ socials, className }: { socials: Token['socials']; className?: string }) {
  const items = (
    [
      ['X profile', socials.x, AtSign],
      ['Telegram', socials.telegram, Send],
      ['Website', socials.website, Globe],
    ] as const
  ).flatMap(([label, url, Icon]) => {
    const safe = safeHttpUrl(url);
    return safe ? [{ label, url: safe, Icon }] : [];
  });
  if (items.length === 0) return null;
  return (
    <span className={cn('relative z-10 inline-flex items-center gap-1.5', className)}>
      {items.map(({ label, url, Icon }) => (
        <a
          key={label}
          href={url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label={label}
          title={label}
          className="text-bone-faint hover:text-bone"
          onClick={(e) => e.stopPropagation()}
        >
          <Icon size={13} strokeWidth={1.5} aria-hidden />
        </a>
      ))}
    </span>
  );
}
