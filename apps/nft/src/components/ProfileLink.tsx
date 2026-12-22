/**
 * In-app link to a Market profile: the `.degen` name when there is one, else the short address;
 * the full address and its emoji form (02 §8.1) in the tooltip (03 §6). Names are untrusted and
 * cleaned by `displayName`.
 */
import type { Address } from '@degen/types';
import { Tooltip, cn, displayName, shortAddress } from '@degen/ui';
import { useMemo } from 'react';
import { emojiOf } from '../lib/accounts';

export function ProfileLink({
  address,
  name,
  className,
}: {
  address: Address;
  name?: string | null;
  className?: string;
}) {
  const emoji = useMemo(() => emojiOf(address), [address]);
  return (
    <Tooltip
      content={
        <span className="grid gap-1">
          <span className="dg-mono">{address}</span>
          {emoji && <span>{emoji}</span>}
        </span>
      }
    >
      <a
        href={`/u/${address}`}
        className={cn(
          'relative z-10 text-bone-dim no-underline hover:text-chem',
          name ? '' : 'font-mono',
          className,
        )}
      >
        {name ? displayName(name) : shortAddress(address)}
      </a>
    </Tooltip>
  );
}
