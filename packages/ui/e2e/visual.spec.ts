import { expect, test } from '@playwright/test';
import { loadStories, openStory } from './stories';

// Mobile viewport 390×844 (P07 DoD). Live/random stories opt out with the `!visual` tag.
for (const story of loadStories().filter((s) => s.tags?.includes('visual'))) {
  test(`visual: ${story.title} / ${story.name}`, async ({ page }) => {
    await openStory(page, story.id);
    await expect(page).toHaveScreenshot(`${story.id}.png`, { fullPage: true });
  });
}
