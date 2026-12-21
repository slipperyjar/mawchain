/**
 * `/roadmap/`: twelve phases in four stages, from the spec to mainnet, on one rail. Each phase says
 * what has to be true for it to end and which apps go live in it. No dates: a phase ends when its
 * test passes.
 */
import { Insignia, LiveDot, cn } from '@degen/ui';
import { Check } from 'lucide-react';
import type { CSSProperties } from 'react';
import { PHASES, STAGES, type PlanPhase } from '../content/plan.ts';
import { PRODUCTS } from '../content/products.ts';
import { JoinBand, PageHero, SectionHead } from '../sections/common.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

const STATE_LABEL: Record<PlanPhase['state'], string> = {
  done: 'Done',
  now: 'Now',
  next: 'Next',
  later: 'Later',
};

function PhaseCard({ p, i }: { p: PlanPhase; i: number }) {
  const apps = p.ships ? PRODUCTS.filter((x) => x.phase === p.ships) : [];
  return (
    <li
      className={cn('wl-phase', `wl-phase--${p.state}`)}
      data-reveal
      style={{ '--d': `${i * 120}ms` } as CSSProperties}
      aria-current={p.state === 'now' ? 'step' : undefined}
    >
      <span className="wl-phase__node" aria-hidden>
        {p.state === 'done' && <Check size={10} strokeWidth={3} />}
      </span>
      <div className="wl-phase__card">
        <div className="wl-phase__top">
          <span className="dg-mark">{p.code}</span>
          <span className={cn('dg-eyebrow wl-phase__state', `wl-phase__state--${p.state}`)}>
            {p.state === 'now' && <LiveDot status="live" size="sm" />}
            <span>{STATE_LABEL[p.state]}</span>
          </span>
        </div>
        <h4 className="wl-phase__title">{p.title}</h4>
        <p className="wl-phase__gate">{p.gate}</p>
        <ul className="wl-phase__items">
          {p.items.map((it) => (
            <li key={it}>{it}</li>
          ))}
        </ul>
        {apps.length > 0 && (
          <ul className="wl-phase__apps" aria-label={`Apps that go live in ${p.title}`}>
            {apps.map((a) => (
              <li key={a.app} className="wl-phase__app">
                <Insignia app={a.app} size={18} title={null} />
                <span>{a.name}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

export function Timeline() {
  return (
    <div className="wl-eras">
      {STAGES.map((st, si) => {
        const phases = PHASES.filter((p) => p.stage === st.id);
        return (
          <section key={st.id} className="wl-era" aria-labelledby={`stage-${st.id}`}>
            <header className="wl-era__head" data-reveal>
              <span className="dg-mono wl-era__no" aria-hidden>
                {String(si + 1).padStart(2, '0')}
              </span>
              <div>
                <h3 id={`stage-${st.id}`} className="wl-era__title">
                  {st.title}
                </h3>
                <p className="wl-era__line">{st.line}</p>
              </div>
            </header>
            <ol className="wl-timeline">
              {phases.map((p, i) => (
                <PhaseCard key={p.code} p={p} i={i} />
              ))}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

export function Roadmap() {
  const done = PHASES.filter((p) => p.state === 'done').length;
  return (
    <SiteShell page="roadmap">
      <PageHero
        scene="clouds"
        seed={5}
        eyebrow={`${PHASES.length} phases · ${STAGES.length} stages`}
        title="Roadmap"
        lead="From the first line of code to mainnet. Each phase ends when its test passes, not on a date."
      />
      <section className="wl-section" aria-labelledby="phases-title">
        <SectionHead
          index="01"
          mark="Phases"
          id="phases-title"
          title="The long way to mainnet"
          sub={`${done} phases are done. Nodes and validators come before anyone trades, and the apps open in waves from the top of the waitlist down.`}
        />
        <Timeline />
      </section>
      <JoinBand line="The waitlist is open. Claim your spot." seed={10} />
    </SiteShell>
  );
}
