/**
 * Client entry helper: hydrates the prerendered page (production) or renders from scratch (dev
 * server, where the HTML has no prerendered markup).
 */
import '../styles/site.css';
import { StrictMode, type ReactNode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';

export function mount(node: ReactNode): void {
  const el = document.getElementById('root');
  if (!el) return;
  const app = <StrictMode>{node}</StrictMode>;
  if (el.firstElementChild) hydrateRoot(el, app);
  else createRoot(el).render(app);
}
