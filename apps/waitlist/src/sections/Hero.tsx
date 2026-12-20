/**
 * Waitlist page hero: fluted glass over cyan, a short title and the waitlist
 * panel beside it (below it on phones, right after the title, so the form is one thumb away).
 */
import { BRAND } from '@degen/config';
import { Eyebrow } from '@degen/ui';
import type { ReactNode } from 'react';
import { GlassBackdrop, Title } from './common.tsx';

export function WaitlistHero({ children }: { children: ReactNode }) {
  return (
    <section className="wl-hero" aria-labelledby="hero-title">
      <GlassBackdrop />
      <div className="wl-hero__inner">
        <div className="wl-hero__copy">
          <Eyebrow className="wl-hero__eyebrow">{BRAND.name} · Waitlist open</Eyebrow>
          <Title id="hero-title" text="Claim your spot" size="page" />
          <p className="wl-hero__sub">
            Sign in with X and take the next spot in line. Your card shows your picture and your
            number: post it and bring your friends in.
          </p>
          <p className="wl-hero__fine">
            Your spot only sets the order of early access. Nothing is for sale.
          </p>
        </div>
        <div className="wl-hero__panel">{children}</div>
      </div>
    </section>
  );
}
