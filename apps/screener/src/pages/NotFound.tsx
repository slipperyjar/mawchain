import { Link } from '@tanstack/react-router';
import { EmptyState } from '@degen/ui';

export function NotFound() {
  return (
    <div className="page">
      <EmptyState
        phrase="Off the map."
        hint="This page does not exist."
        action={
          <Link to="/" className="text-chem underline-offset-4 hover:underline">
            Back to trending
          </Link>
        }
      />
    </div>
  );
}
