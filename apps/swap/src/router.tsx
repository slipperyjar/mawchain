/**
 * Code-based routes (TanStack Router): `/` swap, `/pools`, `/pool/$id`, `/positions`, `/create`
 * (02 §8 canonical swap links). Search params of `/` are validated into the deep-link shape.
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { validateSwapSearch } from './lib/deeplink.ts';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { SwapPage } from './pages/SwapPage.tsx';
import { SwapShell } from './shell/SwapShell.tsx';

// The swap screen ships in the entry chunk (most visits land there from a link); the pool
// screens load on first navigation (or on hover/touch with `defaultPreload: 'intent'`).

const rootRoute = createRootRoute({
  component: SwapShell,
  notFoundComponent: NotFoundPage,
});

const swapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: validateSwapSearch,
  component: SwapPage,
});

const poolsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pools',
  component: lazyRouteComponent(() => import('./pages/PoolsPage.tsx'), 'PoolsPage'),
});

const poolRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pool/$id',
  component: lazyRouteComponent(() => import('./pages/PoolPage.tsx'), 'PoolPage'),
});

const positionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/positions',
  component: lazyRouteComponent(() => import('./pages/PositionsPage.tsx'), 'PositionsPage'),
});

const createPoolRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/create',
  component: lazyRouteComponent(() => import('./pages/CreatePoolPage.tsx'), 'CreatePoolPage'),
});

export const routeTree = rootRoute.addChildren([
  swapRoute,
  poolsRoute,
  poolRoute,
  positionsRoute,
  createPoolRoute,
]);

export function makeRouter() {
  return createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true });
}

export const router = makeRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
