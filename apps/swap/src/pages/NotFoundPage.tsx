/** Unknown route inside Swap: an empty state with the way back. */
import { EmptyState, NotchedCard } from '@degen/ui';
import { RouteButton } from '../components/LinkButton.tsx';

export function NotFoundPage() {
  return (
    <div className="swap-page swap-page--narrow">
      <NotchedCard title="404">
        <EmptyState
          phrase="Page not found."
          hint="It moved or never existed."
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
