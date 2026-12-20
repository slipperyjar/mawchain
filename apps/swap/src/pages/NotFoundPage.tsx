/** Unknown route inside Swap: an empty state with the way back. */
import { EmptyState, NotchedCard } from '@degen/ui';
import { RouteButton } from '../components/LinkButton.tsx';

export function NotFoundPage() {
  return (
    <div className="mx-auto w-full max-w-[720px] px-3 py-6">
      <NotchedCard title="404" marking="OFF THE MAP" className="crosses">
        <EmptyState
          phrase="Nothing at these coordinates."
          hint="The page moved or never existed."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <RouteButton to="/" variant="primary" size="sm">
                Swap
              </RouteButton>
              <RouteButton to="/pools" size="sm">
                Pools
              </RouteButton>
            </div>
          }
        />
      </NotchedCard>
    </div>
  );
}
