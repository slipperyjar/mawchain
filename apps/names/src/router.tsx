/** Routes (P16 §3): `/` search, `/my` the wallet's names, `/$name` one name. */
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { EmptyState } from '@degen/ui';
import { NamesShell } from './components/NamesShell.tsx';
import { MyNamesPage } from './pages/MyNames.tsx';
import { NamePage } from './pages/Name.tsx';
import { SearchPage } from './pages/Search.tsx';

const rootRoute = createRootRoute({
  component: () => (
    <NamesShell>
      <Outlet />
    </NamesShell>
  ),
  notFoundComponent: () => (
    <main className="nm-page">
      <EmptyState phrase="Nothing on this map square." />
    </main>
  ),
});

export interface SearchParams {
  q?: string;
}

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (s: Record<string, unknown>): SearchParams =>
    typeof s['q'] === 'string' && s['q'].length <= 64 ? { q: s['q'] } : {},
  component: SearchPage,
});

const myRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/my',
  component: MyNamesPage,
});

export const nameRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/$name',
  component: NamePage,
});

const routeTree = rootRoute.addChildren([searchRoute, myRoute, nameRoute]);

export function makeRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history, defaultPreload: 'intent', scrollRestoration: true });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
