import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const LCP_BUDGET_MS = 1500;

test('demo token page: LCP under 1.5 s (local)', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  const lcp = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let last = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) last = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        // LCP is final once the page has been idle for a moment.
        setTimeout(() => resolve(last), 1500);
      }),
  );
  test.info().annotations.push({ type: 'lcp', description: `${Math.round(lcp)} ms` });
  console.log(`LCP ${Math.round(lcp)} ms`);
  expect(lcp).toBeGreaterThan(0);
  expect(lcp).toBeLessThan(LCP_BUDGET_MS);
});

test('demo token page: fonts are self-hosted and the DEMO badge is shown', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.hostname !== 'localhost') external.push(r.url());
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByText('DEMO', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Tokens have no value/)).toBeVisible();
  expect(external).toEqual([]);
});

test('demo token page: no axe violations (WCAG 2.1 AA)', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
});
