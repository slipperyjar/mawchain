/**
 * SSR entry for the build-time prerender (scripts/prerender.ts): every page becomes static HTML,
 * so the stamped name and all copy are in the first response. The client hydrates it.
 */
import { renderToString } from 'react-dom/server';
import { Chain } from './pages/Chain.tsx';
import { Ecosystem } from './pages/Ecosystem.tsx';
import { Home } from './pages/Home.tsx';
import { NotFound } from './pages/NotFound.tsx';
import { Privacy } from './pages/Privacy.tsx';
import { Roadmap } from './pages/Roadmap.tsx';
import { Waitlist } from './pages/Waitlist.tsx';
import type { PagePath } from './meta.ts';

export const PAGES = {
  '/': Home,
  '/waitlist/': Waitlist,
  '/chain/': Chain,
  '/ecosystem/': Ecosystem,
  '/roadmap/': Roadmap,
  '/privacy/': Privacy,
  '/404.html': NotFound,
} as const satisfies Record<PagePath, () => unknown>;

export function render(path: PagePath): string {
  const Page = PAGES[path];
  return renderToString(<Page />);
}
