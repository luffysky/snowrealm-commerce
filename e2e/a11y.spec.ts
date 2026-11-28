/** QA-11: every key page passes axe (WCAG 2.1 A/AA) with no serious/critical issues and has no horizontal scroll. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const PAGES = [
  '/', '/search', '/search?category=laptops', '/compare', '/wishlist', '/deals',
  '/tools/budget', '/tools/gifts', '/tools/pc-builder',
  '/journal', '/journal?q=露營', '/journal/snowrealm-official/laptop-buying-guide-2026',
];

for (const path of PAGES) {
  test(`a11y + layout: ${path}`, async ({ page }) => {
    await page.goto(path, { waitUntil: 'networkidle' });
    await expect(page.locator('h1').first()).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'horizontal scroll').toBeLessThanOrEqual(0);

    const r = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .exclude('nextjs-portal') // dev-only overlay
      .analyze();
    const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  });
}

test('product page passes axe', async ({ page }) => {
  await page.goto('/search');
  await page.locator('.pcard-title').first().click();
  await expect(page).toHaveURL(/\/products\//);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});
