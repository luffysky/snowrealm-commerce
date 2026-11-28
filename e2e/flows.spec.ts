/** User flows over synthetic data: blog reading tools, comments + moderation, wishlist share. */
import { expect, test } from '@playwright/test';

const ARTICLE = '/journal/snowrealm-official/laptop-buying-guide-2026';

test('article: TOC jumps to a section, series navigation is present', async ({ page, isMobile }) => {
  await page.goto(ARTICLE);
  const toc = isMobile ? page.locator('.toc-inline') : page.locator('.article-aside .toc');
  if (isMobile) await toc.locator('summary').click().catch(() => {});
  const first = toc.locator('a').first();
  const target = await first.getAttribute('href');
  await first.click();
  await expect(page).toHaveURL(new RegExp(`${target}$`));
  await expect(page.locator('.series-nav')).toBeVisible();
});

test('comment: reader submits → pending; moderator approves → public', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run is enough; it writes data');
  const body = `E2E 留言 ${Date.now()}`;
  // each run looks like a new reader, otherwise repeated local runs hit the 3-per-10-minutes limit
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${Date.now() % 250}.${Math.floor(Math.random() * 250)}.7` });
  await page.goto(ARTICLE);
  await page.getByLabel('暱稱').fill('E2E 讀者');
  await page.getByLabel('留言', { exact: true }).fill(body);
  await page.getByRole('button', { name: '送出留言' }).click();
  await expect(page.getByRole('status').filter({ hasText: '審核通過後' })).toBeVisible();
  await page.reload();
  await expect(page.getByText(body)).toHaveCount(0);

  const admin = await browser.newContext();
  const a = await admin.newPage();
  await a.goto('/dev/login?as=official');
  await a.goto('/admin/content/comments?workspace=snowrealm-official');
  const item = a.locator('.mod-item').filter({ hasText: body });
  await item.getByRole('button', { name: '核准公開' }).click();
  await expect(a.locator('.mod-item').filter({ hasText: body })).toHaveCount(0);
  await admin.close();

  await page.reload();
  await expect(page.locator('.comment-list')).toContainText(body);
});

test('comment: creator workspace cannot see the official moderation queue', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'auth check, desktop only');
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto('/dev/login?as=creatorB');
  await p.goto('/admin/content/comments?workspace=snowrealm-official');
  await expect(p.locator('.mod-item').filter({ hasText: '等待審核中的合成留言' })).toHaveCount(0);
  await ctx.close();
});

test('wishlist: save, share link, open in a fresh browser, add all', async ({ page, browser, context }, info) => {
  test.skip(info.project.name !== 'desktop', 'clipboard flow on desktop');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/search');
  const hearts = page.getByRole('button', { name: '加入願望清單' });
  await hearts.nth(0).click();
  await hearts.nth(0).click(); // the first one flipped to "移除", so nth(0) is now the next card
  await page.goto('/wishlist');
  await expect(page.locator('.pcard-title')).toHaveCount(2);
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }));
  await page.getByRole('button', { name: '分享清單' }).click();
  await expect(page.getByRole('button', { name: '已複製連結' })).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/wishlist\/shared\?l=[A-Za-z0-9_-]{43}$/);

  const other = await browser.newContext();
  const o = await other.newPage();
  await o.goto(url);
  await expect(o.locator('.pcard')).toHaveCount(2);
  await o.getByRole('button', { name: '全部加入我的願望清單' }).click();
  await expect(o.getByText('已加入 2 項。')).toBeVisible();
  await o.goto('/wishlist');
  await expect(o.locator('.pcard-title')).toHaveCount(2);
  await other.close();
});

test('wishlist: export CSV downloads a file with a BOM', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'download on desktop');
  await page.goto('/search');
  await page.getByRole('button', { name: '加入願望清單' }).first().click();
  await page.goto('/wishlist');
  await expect(page.getByRole('button', { name: '匯出 CSV' })).toBeEnabled();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '匯出 CSV' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^wishlist-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  expect(text.startsWith('﻿品牌,商品,最低價')).toBe(true);
});

test('broken share link shows a friendly message', async ({ page }) => {
  await page.goto('/wishlist/shared?l=not-valid');
  await expect(page.getByText('這個分享連結無效或已損毀')).toBeVisible();
});

test('preview link: invalid token is a 404', async ({ page }) => {
  const r = await page.goto('/journal/preview/' + 'x'.repeat(43));
  expect(r?.status()).toBe(404);
});
