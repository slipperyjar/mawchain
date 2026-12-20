/** Routes (P17 §5): `/` quests, `/leaderboard`, `/referrals`, `/badges`. */
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { EmptyState } from '@degen/ui';
import { LinkButton } from './components/LinkButton.tsx';
import { QuestsShell } from './components/QuestsShell.tsx';
import { BadgesPage } from './pages/Badges.tsx';
import { HomePage } from './pages/Home.tsx';
import { LeaderboardPage } from './pages/Leaderboard.tsx';
import { ReferralsPage } from './pages/Referrals.tsx';

const rootRoute = createRootRoute({
  component: () => (
    <QuestsShell>
      <Outlet />
    </QuestsShell>
  ),
  notFoundComponent: () => (
    <main className="qs-page">
      <EmptyState
        phrase="Nothing on this map square."
        action={<LinkButton to="/">Open quests</LinkButton>}
      />
    </main>
  ),
});

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: '/', component: HomePage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/leaderboard',
    component: LeaderboardPage,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/referrals', component: ReferralsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/badges', component: BadgesPage }),
]);

export function makeRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history, defaultPreload: 'intent', scrollRestoration: true });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
