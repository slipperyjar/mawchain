import { EmptyState } from '@degen/ui';
import { LinkButton } from '../components/LinkButton';

/** Unknown route, or an id that is not a collection, an item or an address. */
export function NotFoundPage({ what = 'page' }: { what?: string }) {
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10">
      <EmptyState
        phrase="Nothing deployed at these coordinates."
        hint={`This ${what} does not exist on this network.`}
        action={<LinkButton href="/">Back to the market</LinkButton>}
      />
    </div>
  );
}
