/**
 * Routes of the screener (P12 §1). `/embed/:ta` is a separate entry (embed.html) and never reaches
 * this router. Pages are code-split; the token page pulls the chart lazily.
 */
import { lazy, Suspense, type ComponentType } from 'react';
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  stringifySearchWith,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { ErrorState, Skeleton } from '@degen/ui';
import { ScreenerShell } from './shell/ScreenerShell';
import { NotFound } from './pages/NotFound';

function page(load: () => Promise<{ default: ComponentType }>) {
  const C = lazy(load);
  return function Page() {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <C />
      </Suspense>
    );
  };
}

function PageSkeleton() {
  return (
    <div className="page grid gap-gap">
      <Skeleton height={28} width="40%" />
      <Skeleton height={420} />
    </div>
  );
}

function RouteError({ error, reset }: ErrorComponentProps) {
  return (
    <div className="page">
      <ErrorState
        message={error instanceof Error ? error.message : 'Page failed to load'}
        onRetry={reset}
      />
    </div>
  );
}

const root = createRootRoute({
  component: () => (
    <ScreenerShell>
      <Outlet />
    </ScreenerShell>
  ),
  notFoundComponent: NotFound,
  errorComponent: RouteError,
});

const search = (s: Record<string, unknown>) => s;

export const routes = {
  home: createRoute({
    getParentRoute: () => root,
    path: '/',
    validateSearch: search,
    component: page(() => import('./pages/Home')),
  }),
  newPairs: createRoute({
    getParentRoute: () => root,
    path: '/new',
    validateSearch: search,
    component: page(() => import('./pages/NewPairs')),
  }),
  gainers: createRoute({
    getParentRoute: () => root,
    path: '/gainers',
    validateSearch: search,
    component: page(() => import('./pages/Gainers')),
  }),
  graduated: createRoute({
    getParentRoute: () => root,
    path: '/graduated',
    component: page(() => import('./pages/Graduated')),
  }),
  watchlist: createRoute({
    getParentRoute: () => root,
    path: '/watchlist',
    component: page(() => import('./pages/Watchlist')),
  }),
  token: createRoute({
    getParentRoute: () => root,
    path: '/t/$ta',
    validateSearch: search,
    component: page(() => import('./pages/TokenPage')),
  }),
  api: createRoute({
    getParentRoute: () => root,
    path: '/api',
    component: page(() => import('./pages/ApiDocs')),
  }),
};

const tree = root.addChildren(Object.values(routes));

export const router = createRouter({
  routeTree: tree,
  defaultPreload: 'intent',
  scrollRestoration: true,
  // plain `minLiq=100` in shared links (the default would quote numeric strings)
  stringifySearch: stringifySearchWith(JSON.stringify),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
