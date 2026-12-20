import { EmptyState } from '@degen/ui';
import { LinkButton } from '../components/LinkButton';

/** Unknown route, or an id that is not a collection, an item or an address. */
export function NotFoundPage({ what = 'page' }: { what?: string }) {
  return (
    <div className="nft-page max-w-[720px]">
      <EmptyState
        phrase="Nothing here."
        hint={`This ${what} does not exist on this network.`}
        action={<LinkButton href="/">Back to the market</LinkButton>}
      />
    </div>
  );
}
