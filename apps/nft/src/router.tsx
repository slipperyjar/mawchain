/**
 * Routes (P15 §1), code-based TanStack Router: `/` explore, `/c/$addr` collection, `/c/$addr/$id`
 * item, `/drops/$addr` mint page, `/create` launchpad wizard, `/u/$addr` profile, `/cart` sweep
 * cart. Pages load lazily; the wizard (fflate, canvas) stays out of the first chunk.
 */
import { Skeleton } from '@degen/ui';
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { Shell } from './components/Shell';
import { parseCollectionSearch } from './lib/filters';
import { NotFoundPage } from './pages/NotFoundPage';

export const HOME_WINDOWS = ['h1', 'h24', 'd7'] as const;
export type HomeWindow = (typeof HOME_WINDOWS)[number];

export interface HomeSearch {
  w?: HomeWindow;
}

export const PROFILE_TABS = ['owned', 'listed', 'offers', 'activity', 'created'] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];

export interface ProfileSearch {
  tab?: ProfileTab;
}

export interface DropSearch {
  /** set right after a deploy: shows the DEPLOYED stamp */
  deployed?: 1;
}

export function parseHomeSearch(s: Record<string, unknown>): HomeSearch {
  return typeof s.w === 'string' &&
    (HOME_WINDOWS as readonly string[]).includes(s.w) &&
    s.w !== 'h24'
    ? { w: s.w as HomeWindow }
    : {};
}

export function parseProfileSearch(s: Record<string, unknown>): ProfileSearch {
  return typeof s.tab === 'string' &&
    (PROFILE_TABS as readonly string[]).includes(s.tab) &&
    s.tab !== 'owned'
    ? { tab: s.tab as ProfileTab }
    : {};
}

export function parseDropSearch(s: Record<string, unknown>): DropSearch {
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

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: parseHomeSearch,
  component: lazyRouteComponent(() => import('./pages/HomePage'), 'HomePage'),
});

const collectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/c/$addr',
  validateSearch: parseCollectionSearch,
  component: lazyRouteComponent(() => import('./pages/CollectionPage'), 'CollectionPage'),
});

const itemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/c/$addr/$id',
  component: lazyRouteComponent(() => import('./pages/ItemPage'), 'ItemPage'),
});

const dropRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/drops/$addr',
  validateSearch: parseDropSearch,
  component: lazyRouteComponent(() => import('./pages/DropPage'), 'DropPage'),
});

const createCollectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/create',
  component: lazyRouteComponent(() => import('./create/CreatePage'), 'CreatePage'),
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/u/$addr',
  validateSearch: parseProfileSearch,
  component: lazyRouteComponent(() => import('./pages/ProfilePage'), 'ProfilePage'),
});

const cartRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/cart',
  component: lazyRouteComponent(() => import('./pages/CartPage'), 'CartPage'),
});

export const routeTree = rootRoute.addChildren([
  homeRoute,
  collectionRoute,
  itemRoute,
  dropRoute,
  createCollectionRoute,
  profileRoute,
  cartRoute,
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
