/**
 * `/`: the ripple hero, the manifesto, the two pillars of the chain, the app marquee, the roadmap
 * teaser and the call to the waitlist page.
 */
import { JoinBand } from '../sections/common.tsx';
import { AppMarquee, HomeHero, Manifesto, Pillars, RoadmapTeaser } from '../sections/home.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

export function Home() {
  return (
    <SiteShell page="home">
      <HomeHero />
      <Manifesto />
      <Pillars />
      <AppMarquee />
      <RoadmapTeaser />
      <JoinBand line="The waitlist is open. Claim your spot." />
    </SiteShell>
  );
}
