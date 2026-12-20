/**
 * Routes of the terminal (P13): `/` → Pulse, `/pulse`, `/t/:ta`, `/portfolio`, `/tracker`.
 * Pages are code-split; the token page pulls the chart lazily.
 */
import { lazy, Suspense, type ComponentType } from 'react';
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { ErrorState, Skeleton } from '@degen/ui';
import { NotFound } from './pages/NotFound';
import { TerminalShell } from './shell/TerminalShell';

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
    <TerminalShell>
      <Outlet />
    </TerminalShell>
  ),
  notFoundComponent: NotFound,
  errorComponent: RouteError,
});

export const routes = {
  home: createRoute({
    getParentRoute: () => root,
    path: '/',
    beforeLoad: () => {
      throw redirect({ to: '/pulse', replace: true });
    },
  }),
  pulse: createRoute({
    getParentRoute: () => root,
    path: '/pulse',
    component: page(() => import('./pages/PulsePage')),
  }),
  token: createRoute({
    getParentRoute: () => root,
    path: '/t/$ta',
    component: page(() => import('./pages/TokenPage')),
  }),
  portfolio: createRoute({
    getParentRoute: () => root,
    path: '/portfolio',
    component: page(() => import('./pages/PortfolioPage')),
  }),
  tracker: createRoute({
    getParentRoute: () => root,
    path: '/tracker',
    component: page(() => import('./pages/TrackerPage')),
  }),
};

const tree = root.addChildren(Object.values(routes));

export const router = createRouter({
  routeTree: tree,
  defaultPreload: 'intent',
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
