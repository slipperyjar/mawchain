import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loadStories, openStory } from './stories';

// Every story, both densities (stories ship Comfort and Dense variants): WCAG 2.1 A/AA incl. contrast.
for (const story of loadStories()) {
  test(`a11y: ${story.title} / ${story.name}`, async ({ page }) => {
    await openStory(page, story.id);
    const result = await new AxeBuilder({ page })
      .include('#storybook-root')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const summary = result.violations.map((v) => ({
      rule: v.id,
      impact: v.impact,
      nodes: v.nodes
        .slice(0, 3)
        .map((n) => `${n.target.join(' ')} — ${n.failureSummary?.split('\n')[1] ?? ''}`),
    }));
    expect(summary).toEqual([]);
  });
}
