/** `404.html`: served by Workers Static Assets for unknown paths (`not_found_handling`). */
import { EmptyState } from '@degen/ui';
import { PageHero } from '../sections/common.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

export function NotFound() {
  return (
    <SiteShell page="notfound">
      <PageHero
        scene="vortex"
        seed={6}
        eyebrow="Error 404"
        title="Page not found"
        lead="This page moved or never existed."
      />
      <section className="wl-section">
        <EmptyState
          phrase="Nothing here."
          hint="Head back to the waitlist, or read how the chain works."
          action={
            <span className="wl-404__links">
              <a className="dg-btn dg-btn--primary dg-btn--md dg-btn--filled" href="/">
                <span className="dg-btn__content">
                  <span className="dg-btn__label">Back to the waitlist</span>
                </span>
              </a>
              <a className="dg-btn dg-btn--secondary dg-btn--md" href="/chain/">
                <span className="dg-btn__content">
                  <span className="dg-btn__label">The chain</span>
                </span>
              </a>
            </span>
          }
        />
      </section>
    </SiteShell>
  );
}
