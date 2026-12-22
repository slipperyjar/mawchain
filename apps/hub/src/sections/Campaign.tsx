/** Testnet campaign (P16 §1.7): a way into Quests (P17) with the honest wording. */
import { Eyebrow, GlassBackdrop, Insignia, links } from '@degen/ui';
import { memo } from 'react';

export const Campaign = memo(function Campaign() {
  return (
    <section className="hub-section hub-campaign" aria-labelledby="campaign-title">
      <div className="hub-campaign__plate">
        <GlassBackdrop variant="band" />
        <span className="hub-campaign__patch" aria-hidden>
          <Insignia app="quests" size={32} title={null} />
        </span>
        <div className="hub-campaign__copy">
          <Eyebrow>Testnet campaign</Eyebrow>
          <h2 id="campaign-title" className="hub-campaign__title">
            Earn points on the testnet
          </h2>
          <p className="hub-campaign__lede">
            Complete tasks, climb the board and bring friends. Points have no promised value.
          </p>
        </div>
        <a className="dg-btn dg-btn--primary dg-btn--filled dg-btn--lg" href={links().quests()}>
          <span className="dg-btn__content">
            <span className="dg-btn__label">Open Quests</span>
          </span>
        </a>
      </div>
    </section>
  );
});
