/** QA-11: every key page passes axe (WCAG 2.1 A/AA) with no serious/critical issues and has no horizontal scroll. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const PAGES = [
  '/', '/search', '/search?category=laptops', '/compare', '/wishlist', '/deals',
  '/tools/budget', '/tools/gifts', '/tools/pc-builder', '/tools/advisor',
  '/journal', '/journal?q=露營', '/journal/snowrealm-official/laptop-buying-guide-2026', '/calendar', '/me', '/research/shopping-habits-2026', '/research/withdraw', '/c/creator-b', '/academy', '/academy/creator-starter', '/academy/creator-starter/disclosure-rules',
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
  const href = await page.locator('.pcard-title').first().getAttribute('href');
  expect(href).toMatch(/^\/products\//);
  // load it directly: running axe mid client-side navigation gives flaky results
  await page.goto(href!, { waitUntil: 'networkidle' });
  await expect(page.locator('h1').first()).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' ' + n.html.slice(0, 120)).join(' | ')}`)).toEqual([]);
});

for (const tab of ['sources', 'observations', 'opportunities', 'experiments', 'surveys', 'competitors', 'calendar']) {
  test(`admin Market Radar (${tab}) passes axe and has no horizontal scroll`, async ({ page }) => {
    await page.goto('/dev/login?as=official');
    await page.goto(`/admin/radar?tab=${tab}`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Market Radar', level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
}

test('buyer center (signed in) and privacy desk pass axe', async ({ page }) => {
  await page.goto('/dev/login?as=buyer&next=/me');
  await expect(page.getByRole('heading', { name: '買家中心', level: 1 })).toBeVisible();
  for (const url of ['/me']) {
    await page.goto(url, { waitUntil: 'networkidle' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }
  for (const url of ['/admin/sites', '/admin/retention', '/admin', '/admin/academy', '/admin/notifications']) {
    await page.goto('/dev/login?as=official&next=' + url);
    await page.goto(url, { waitUntil: 'networkidle' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const rs = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(rs.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${url} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }
  await page.goto('/dev/login?as=creatorB&next=/admin/site');
  for (const url of ['/admin/site?workspace=creator-b', '/admin/studio?workspace=creator-b']) {
    await page.goto(url, { waitUntil: 'networkidle' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const rc = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(rc.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${url} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }
  await page.goto('/dev/login?as=official&next=/admin/privacy');
  await page.goto('/admin/privacy', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '隱私請求', level: 1 })).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
});

test('event delivery desk passes axe, has no horizontal scroll, and can run a dispatch', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/outbox');
  for (const tab of ['dead', 'pending', 'sent']) {
    await page.goto(`/admin/outbox?tab=${tab}`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: '事件投遞', level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }
  await page.getByRole('button', { name: '立即派送一次' }).click();
  await expect(page.getByRole('status')).toContainText('已派送');
});

test('event delivery desk is closed to signed-out visitors and the cron endpoint fails closed', async ({ page }) => {
  await page.goto('/dev/logout');
  await page.goto('/admin/outbox');
  await expect(page.getByText('需要官方工作空間的權限')).toBeVisible();
  expect((await page.request.get('/api/cron/dispatch-outbox')).status()).toBe(401);
});

test('advisor: a plain-language need gives picks with reasons, sources and unknowns; results pass axe', async ({ page }) => {
  await page.goto('/tools/advisor', { waitUntil: 'networkidle' });
  await page.getByLabel('你想買什麼？').fill('3 萬 5 以內、通勤用的輕薄筆電');
  await page.getByRole('button', { name: '幫我挑' }).click();
  await expect(page.getByText('我理解的需求')).toBeVisible();
  await expect(page.getByText('類別：筆記型電腦')).toBeVisible();
  const cards = page.locator('.gift-grid .pcard');
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeLessThanOrEqual(5);
  await expect(cards.first().getByText(/來源：/)).toBeVisible();
  await expect(page.getByText(/不考慮佣金/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  // an unclear request asks a question instead of guessing
  await page.getByLabel('你想買什麼？').fill('推薦一下');
  await page.getByRole('button', { name: '幫我挑' }).click();
  await expect(page.getByText('想找哪一類商品？')).toBeVisible();
});

test('product evidence: refurbished comparison, durability and a review summary that stays closed in TW', async ({ page }) => {
  const air14 = 'c0000001-0000-4000-8000-000000000001';
  await page.goto(`/products/${air14}`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '全新／整新／二手比較' })).toBeVisible();
  const table = page.locator('#evidence table');
  await expect(table.getByText('整新品')).toBeVisible();
  await expect(table.getByText('未知').first()).toBeVisible(); // used offer: warranty unknown
  await expect(page.getByRole('heading', { name: '耐用與維修' })).toBeVisible();
  await expect(page.getByText('7/10')).toBeVisible();
  await expect(page.getByText('這個市場尚未開放評論摘要')).toBeVisible();
  // the refurbished price is not the "lowest price" in the price table
  await expect(page.locator('#prices .best .price')).toHaveText(/32,900/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  const api = await page.request.get(`/v1/products/${air14}/review-summary?market=TW`);
  expect(api.status()).toBe(200);
  expect((await api.json()).status).toBe('market_disabled');
});

test('dark mode: the header toggle switches and remembers the theme; key pages pass axe in dark', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  const toggle = page.getByRole('button', { name: /切換為(深色|淺色)模式/ });
  if ((await toggle.getAttribute('aria-label')) === '切換為淺色模式') await toggle.click(); // start from light
  await page.getByRole('button', { name: '切換為深色模式' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: '切換為淺色模式' })).toHaveAttribute('aria-pressed', 'true');
  for (const url of ['/', '/journal', '/journal/creator-b/editing-laptop-notes', '/academy/creator-starter/creator-affiliate-basics', '/search', '/deals']) {
    await page.goto(url, { waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); // remembered across pages
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(15, 23, 20)');
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${url} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }
  await page.getByRole('button', { name: '切換為淺色模式' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
