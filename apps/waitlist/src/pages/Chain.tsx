/** `/chain/`: how the chain works, animated on scroll. */
import { BRAND } from '@degen/config';
import { OWN_COIN_TYPE, PREFIX, TA_SUFFIX } from '../content/chain.ts';
import {
  AddressAnatomy,
  BlockConveyor,
  CoinLife,
  HONESTY,
  ModuleList,
  SpecSheet,
  StackDiagram,
  TaGrinder,
} from '../sections/chain.tsx';
import { JoinBand, PageHero, SectionHead } from '../sections/common.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

const CLOCK = [
  {
    k: 'Block time',
    v: '≈ 1 s',
    t: 'A new block about every second. Your trade lands in the next one.',
  },
  {
    k: 'Finality',
    v: 'Instant',
    t: 'Committed means final. No reorgs, no waiting for confirmations.',
  },
  { k: 'Validators', v: 'Up to 50', t: 'Proof of stake with a 24-hour unbonding period.' },
];

export function Chain() {
  return (
    <SiteShell page="chain">
      <PageHero
        scene="smoke"
        seed={1}
        eyebrow="The chain"
        title="Markets, built in"
        lead={`${BRAND.name} is a layer-1 where markets live in the chain itself: coins, bonding curves, pools, NFTs and names are native, every account has its own ${PREFIX}… address, and a block is final in about a second.`}
        art={<BlockConveyor />}
      />

      <section className="wl-section" aria-labelledby="clock-title">
        <SectionHead
          index="01"
          mark="Consensus"
          id="clock-title"
          title="One second. Final."
          sub="CometBFT consensus: a block is final the moment it commits."
        />
        <dl className="wl-gauges">
          {CLOCK.map((c, i) => (
            <div
              key={c.k}
              className="wl-gauge"
              data-reveal
              style={{ ['--d' as string]: `${i * 90}ms` }}
            >
              <dt className="dg-mark">{c.k}</dt>
              <dd className="wl-gauge__v">{c.v}</dd>
              <dd className="wl-gauge__t">{c.t}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="wl-section" aria-labelledby="id-title">
        <SectionHead
          index="02"
          mark="Identity"
          id="id-title"
          title="An address that is yours"
          sub={
            OWN_COIN_TYPE
              ? `Your seed phrase derives a ${PREFIX}… address with the network's own coin type, so the same phrase gives different keys on other chains.`
              : `Your seed phrase derives a ${PREFIX}… address. A built-in checksum catches typos before you send.`
          }
        />
        <AddressAnatomy />
        {TA_SUFFIX && (
          <div className="wl-split">
            <div className="wl-split__copy" data-reveal>
              <h3 className="wl-h3">Coins get addresses too</h3>
              <p>
                Every coin on the chain has a Token Address: 32 bytes, derived from the creator and
                a salt. Launchpad coins end in <span className="dg-mono wl-chem">…{TA_SUFFIX}</span>
                , so you can tell them apart at a glance.
              </p>
              <p>
                Finding that salt takes thousands of tries. The browser does it before you launch.
                Try it: this runs the real SDK code on your device.
              </p>
            </div>
            <TaGrinder />
          </div>
        )}
      </section>

      <section className="wl-section" aria-labelledby="mods-title">
        <SectionHead
          index="03"
          mark="Modules"
          id="mods-title"
          title="Native, not contracts"
          sub="Markets are part of the chain, written in Go. No VM and no custom contracts: one set of rules for every coin."
        />
        <ModuleList />
      </section>

      <CoinLife />

      <section className="wl-section" aria-labelledby="stack-title">
        <SectionHead
          index="05"
          mark="Stack"
          id="stack-title"
          title="One stack, end to end"
          sub="One config file names the network, its prefix and its coin. Everything downstream reads it."
        />
        <StackDiagram />
      </section>

      <section className="wl-section" aria-labelledby="spec-title">
        <SectionHead index="06" mark="Specification" id="spec-title" title="The numbers" />
        <div className="wl-specwrap">
          <SpecSheet />
          <aside className="dg-card wl-honest" data-reveal aria-labelledby="honest-title">
            <h3 id="honest-title" className="wl-h3">
              Good to know
            </h3>
            <ul>
              {HONESTY.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </aside>
        </div>
      </section>

      <JoinBand line="Access opens in waves. Your spot on the waitlist sets the order." seed={8} />
    </SiteShell>
  );
}
