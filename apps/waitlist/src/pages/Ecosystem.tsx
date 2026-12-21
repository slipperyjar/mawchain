/** `/ecosystem/`: every app of the network, by what you do with it. */
import { BRAND } from '@degen/config';
import { JoinBand, PageHero, SectionHead } from '../sections/common.tsx';
import { AppWall, CoinLoop, ProductGroups, SHARED } from '../sections/ecosystem.tsx';
import { PRODUCTS, PHASE_SHORT } from '../content/products.ts';
import { SiteShell } from '../shell/SiteShell.tsx';

export function Ecosystem() {
  const alpha = PRODUCTS.filter((p) => p.phase === 'α').length;
  return (
    <SiteShell page="ecosystem">
      <PageHero
        scene="clouds"
        seed={3}
        eyebrow="Ecosystem"
        title="Every app, one wallet"
        lead={`${PRODUCTS.length} apps that share one wallet and one look. ${alpha} open first, in ${PHASE_SHORT['α'].toLowerCase()} of the roadmap; the rest follow in ${PHASE_SHORT['β'].toLowerCase()}.`}
        art={<AppWall />}
      />
      <section className="wl-section" aria-labelledby="loop-title">
        <SectionHead
          index="01"
          mark="The loop"
          id="loop-title"
          title="One coin, every app"
          sub="Get gas, launch a coin, trade it and check it, without leaving the network."
        />
        <CoinLoop />
      </section>
      <ProductGroups />
      <section className="wl-section" aria-labelledby="shared-title">
        <SectionHead
          index="06"
          mark="Shared kit"
          id="shared-title"
          title={`Built as one ${BRAND.short}`}
        />
        <dl className="wl-shared">
          {SHARED.map((s, i) => (
            <div
              key={s.k}
              className="wl-shared__item"
              data-reveal
              style={{ ['--d' as string]: `${i * 70}ms` }}
            >
              <dt className="wl-h3">{s.k}</dt>
              <dd>{s.t}</dd>
            </div>
          ))}
        </dl>
      </section>
      <JoinBand line="Every app opens to the waitlist first." seed={9} />
    </SiteShell>
  );
}
