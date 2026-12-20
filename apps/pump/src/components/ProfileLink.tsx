/**
 * In-app link to a Pump profile: the `.degen` name when there is one, else the short address;
 * the full address in the tooltip (03 §6). Names are untrusted and cleaned by `displayName`.
 */
import type { Address } from '@degen/types';
import { Tooltip, cn, displayName, shortAddress } from '@degen/ui';

export function ProfileLink({
  address,
  name,
  className,
}: {
  address: Address;
  name?: string | null;
  className?: string;
}) {
  return (
    <Tooltip content={<span className="dg-mono">{address}</span>}>
      <a
        href={`/profile/${address}`}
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
