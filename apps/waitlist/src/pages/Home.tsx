/**
 * `/`: the ripple hero, the manifesto on a sheet of its own, the rules every launched coin follows,
 * the two pillars of the chain, the app marquee, the roadmap teaser and the call to the waitlist
 * page.
 */
import { JoinBand } from '../sections/common.tsx';
import { Sheet } from '../sections/halftone.tsx';
import {
  AppMarquee,
  HomeHero,
  Manifesto,
  Pillars,
  RoadmapTeaser,
  Rules,
} from '../sections/home.tsx';
import { SiteShell } from '../shell/SiteShell.tsx';

export function Home() {
  return (
    <SiteShell page="home">
      <HomeHero />
      <Sheet seed={3}>
        <Manifesto />
      </Sheet>
      <Rules />
      <Pillars />
      <AppMarquee />
      <RoadmapTeaser />
      <JoinBand line="Access opens in waves, from the top of the line down." />
    </SiteShell>
  );
}
