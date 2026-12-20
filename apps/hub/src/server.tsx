/**
 * SSR entry for the build-time prerender (scripts/prerender.ts): renders each page to static HTML
 * so the hero text is in the first response (LCP = DOM text, P16 §1). The client hydrates it.
 */
import { renderToString } from 'react-dom/server';
import { HubProvider } from './data/hub-context.tsx';
import { Brand } from './pages/Brand.tsx';
import { Home } from './pages/Home.tsx';
import { Status } from './pages/Status.tsx';

export const PAGES = {
  '/': Home,
  '/status/': Status,
  '/brand/': Brand,
} as const;

export type PagePath = keyof typeof PAGES;

export function render(path: PagePath): string {
  const Page = PAGES[path];
  return renderToString(
    <HubProvider>
      <Page />
    </HubProvider>,
  );
}
