import { Link } from '@tanstack/react-router';
import { EmptyState } from '@degen/ui';

export function NotFound() {
  return (
    <div className="page">
      <EmptyState
        phrase="Nothing in this trench."
        hint="The page does not exist."
        action={
          <Link to="/pulse" className="dg-btn dg-btn--primary dg-btn--md">
            <span className="dg-btn__content">
              <span className="dg-btn__label">Back to Pulse</span>
            </span>
          </Link>
        }
      />
    </div>
  );
}
