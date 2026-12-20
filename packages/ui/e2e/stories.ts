import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

export interface StoryEntry {
  id: string;
  title: string;
  name: string;
  type: 'story' | 'docs';
  tags?: string[];
}

/** Stories from the built Storybook index (dist/storybook/index.json). */
export function loadStories(): StoryEntry[] {
  const file = fileURLToPath(new URL('../dist/storybook/index.json', import.meta.url));
  const index = JSON.parse(readFileSync(file, 'utf8')) as { entries: Record<string, StoryEntry> };
  return Object.values(index.entries).filter((e) => e.type === 'story');
}

/** Fixture clock: same instant as fixtures/demo.ts → NOW, so «3h ago» never drifts. */
export const FIXTURE_NOW = Date.UTC(2026, 11, 8, 12, 0, 0);

export async function openStory(page: Page, id: string): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(`/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`);
  await page.locator('#storybook-root > *').first().waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  // let effects settle (virtualizer measure, chart first paint)
  await page.waitForTimeout(400);
}
