/** Unknown route inside Bridge: an empty state with the way back. */
import { EmptyState, NotchedCard } from '@degen/ui';
import { RouteButton } from '../components/LinkButton.tsx';

export function NotFoundPage() {
  return (
    <div className="bridge-page bridge-page--narrow">
      <NotchedCard title="404">
        <EmptyState
          phrase="Page not found."
          hint="It moved or never existed."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <RouteButton to="/" variant="primary" size="sm">
                Bridge
              </RouteButton>
              <RouteButton to="/history" size="sm">
                History
              </RouteButton>
            </div>
          }
        />
      </NotchedCard>
    </div>
  );
}
