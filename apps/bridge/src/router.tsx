/**
 * Code-based routes (TanStack Router): `/` the form (02 §8 deep link `?from&to&asset`), `/tx/$id`
 * the tracker, `/history`, `/status`.
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { validateBridgeSearch } from './lib/deeplink.ts';
import { BridgePage } from './pages/BridgePage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { BridgeShell } from './shell/BridgeShell.tsx';

const rootRoute = createRootRoute({
  component: BridgeShell,
  notFoundComponent: NotFoundPage,
});

const bridgeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: validateBridgeSearch,
  component: BridgePage,
});

const txRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tx/$id',
  component: lazyRouteComponent(() => import('./pages/TxPage.tsx'), 'TxPage'),
});

const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/history',
  component: lazyRouteComponent(() => import('./pages/HistoryPage.tsx'), 'HistoryPage'),
});

const statusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/status',
  component: lazyRouteComponent(() => import('./pages/StatusPage.tsx'), 'StatusPage'),
});

export const routeTree = rootRoute.addChildren([bridgeRoute, txRoute, historyRoute, statusRoute]);

export function makeRouter() {
  return createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true });
}

export const router = makeRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
