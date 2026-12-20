/**
 * `/waitlist/`: the waitlist panel (sign in with X, your spot, your card), how the line works and
 * the FAQ. The X sign-in result (`?x=`) lands here.
 */
import { ChevronDown } from 'lucide-react';
import type { CSSProperties } from 'react';
import { FAQ, STEPS } from '../content/plan.ts';
import { useWaitlist } from '../lib/useWaitlist.ts';
import { SectionHead } from '../sections/common.tsx';
import { Enlist } from '../sections/Enlist.tsx';
import { WaitlistHero } from '../sections/Hero.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

function HowItWorks() {
  return (
    <section className="wl-section" aria-labelledby="how-title">
      <SectionHead
        index="01"
        mark="How it works"
        id="how-title"
        title="Three steps, no tasks"
        sub="No points, no invites to chase. First come, first served."
      />
      <ol className="wl-steps">
        {STEPS.map((st, i) => (
          <li key={st.title} data-reveal style={{ '--d': `${i * 90}ms` } as CSSProperties}>
            <span className="dg-mono wl-steps__no" aria-hidden>
              {String(i + 1).padStart(2, '0')}
            </span>
            <h3 className="wl-h3">{st.title}</h3>
            <p>{st.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Faq() {
  return (
    <section className="wl-section" aria-labelledby="faq-title">
      <SectionHead index="02" mark="FAQ" id="faq-title" title="Common questions" />
      <div className="wl-faq">
        {FAQ.map((f, i) => (
          <details
            key={f.q}
            className="wl-faq__item"
            data-reveal
            style={{ '--d': `${(i % 4) * 60}ms` } as CSSProperties}
          >
            <summary>
              <span>{f.q}</span>
              <ChevronDown size={18} strokeWidth={1.5} aria-hidden className="wl-faq__chev" />
            </summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Waitlist() {
  const model = useWaitlist();
  return (
    <SiteShell page="waitlist">
      <WaitlistHero>
        <Enlist model={model} />
      </WaitlistHero>
      <HowItWorks />
      <Faq />
    </SiteShell>
  );
}
