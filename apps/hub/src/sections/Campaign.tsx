/** Testnet campaign (P16 §1.7): a way into Quests (P17) with the honest wording. */
import { Insignia, links } from '@degen/ui';
import { memo } from 'react';

export const Campaign = memo(function Campaign() {
  return (
    <section className="hub-section hub-campaign" aria-labelledby="campaign-title">
      <div className="hub-campaign__plate">
        <span className="hub-campaign__patch" aria-hidden>
          <Insignia app="quests" size={48} title={null} />
        </span>
        <div className="hub-campaign__copy">
          <span className="dg-mark">UNIT-05 · TESTNET CAMPAIGN</span>
          <h2 id="campaign-title" className="hub-section__title">
            Earn your stripes
          </h2>
          <p className="hub-section__lede">
            Complete tasks on the testnet, climb the board, bring your squad. Points have no
            promised value.
          </p>
        </div>
        <a className="dg-btn dg-btn--secondary dg-btn--lg" href={links().quests()}>
          <span className="dg-btn__content">
            <span className="dg-btn__label">Open Quests</span>
          </span>
        </a>
      </div>
    </section>
  );
});
