/**
 * Routes (P11 §1), code-based TanStack Router: `/` board, `/create` deploy form, `/t/$ta` coin page,
 * `/profile/$addr` profile. Pages load lazily so the board paints first; the chart and the
 * wallet stack stay out of the first chunk.
 */
import { Skeleton } from '@degen/ui';
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { Shell } from './components/Shell';
import { BOARD_TABS, type BoardTab } from './hooks/useBoard';
import { NotFoundPage } from './pages/NotFoundPage';

export interface BoardSearch {
  tab?: BoardTab;
}

export interface TokenSearch {
  /** set right after a deploy: shows the DEPLOYED stamp and Share on X */
  deployed?: 1;
}

export function parseBoardSearch(s: Record<string, unknown>): BoardSearch {
  const tab = typeof s.tab === 'string' ? (s.tab as BoardTab) : undefined;
  return tab && BOARD_TABS.includes(tab) && tab !== 'trending' ? { tab } : {};
}

export function parseTokenSearch(s: Record<string, unknown>): TokenSearch {
  return s.deployed === 1 || s.deployed === '1' ? { deployed: 1 } : {};
}

function PagePending() {
  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-gap-lg px-4 py-5 md:px-6">
      <Skeleton height={56} />
      <Skeleton height={320} />
    </div>
  );
}

const rootRoute = createRootRoute({ component: Shell, notFoundComponent: () => <NotFoundPage /> });

const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: parseBoardSearch,
  component: lazyRouteComponent(() => import('./pages/BoardPage'), 'BoardPage'),
});

const createCoinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/create',
  component: lazyRouteComponent(() => import('./pages/CreatePage'), 'CreatePage'),
});

const tokenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/t/$ta',
  validateSearch: parseTokenSearch,
  component: lazyRouteComponent(() => import('./pages/TokenPage'), 'TokenPage'),
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile/$addr',
  component: lazyRouteComponent(() => import('./pages/ProfilePage'), 'ProfilePage'),
});

export const routeTree = rootRoute.addChildren([
  boardRoute,
  createCoinRoute,
  tokenRoute,
  profileRoute,
]);

export function makeRouter() {
  return createRouter({
    routeTree,
    defaultPreload: 'intent',
    defaultPendingComponent: PagePending,
    defaultPendingMs: 150,
    scrollRestoration: true,
  });
}

export const router = makeRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
