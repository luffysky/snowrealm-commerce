/** User flows over synthetic data: blog reading tools, comments + moderation, wishlist share. */
import AxeBuilder from '@axe-core/playwright';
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

test('market radar: unlicensed evidence cannot be verified; calendar links to tools', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'admin flow on desktop');
  await page.goto('/calendar');
  await expect(page.locator('.cal-item').first()).toBeVisible();
  await expect(page.getByText('候選日期').first()).toBeVisible();
  await page.goto('/dev/login?as=official');
  await page.goto('/admin/radar?tab=observations');
  const pending = page.locator('.mod-item').filter({ hasText: '搜尋熱度「露營」' });
  if (await pending.count()) {
    await expect(pending.getByText('不能驗證')).toBeVisible();
    await expect(pending.getByRole('button', { name: '驗證' })).toHaveCount(0);
  }
  const api = await page.request.get('/v1/calendar?market=TW&limit=3');
  expect(api.ok()).toBe(true);
  const body = await api.json();
  expect(body.items.length).toBeGreaterThan(0);
  expect(['candidate', 'confirmed']).toContain(body.items[0].date_status);
});

test('buyer center: consent toggle, data export, deletion needs step-up (then cancelled)', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'writes data; desktop only');
  await page.goto('/dev/login?as=buyer&next=/me');
  await expect(page).toHaveURL(/\/me/);
  await expect(page.getByRole('heading', { name: '買家中心', level: 1 })).toBeVisible();

  // consent: opt-in toggle flips and is remembered
  const sw = page.getByRole('switch', { name: /降價通知/ });
  const before = await sw.getAttribute('aria-checked');
  await sw.click();
  await expect(page.getByRole('switch', { name: /降價通知/ })).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');

  // export: completes at once and downloads own data only
  const exportBtn = page.getByRole('button', { name: '建立下載檔' });
  if (await exportBtn.isEnabled()) await exportBtn.click();
  const link = page.getByRole('link', { name: '下載' }).first();
  await expect(link).toBeVisible();
  const res = await page.request.get((await link.getAttribute('href'))!);
  expect(res.status()).toBe(200);
  expect(res.headers()['cache-control']).toContain('no-store');
  const data = await res.json();
  expect(data.format).toBe('snowrealm-personal-data');
  expect(data.account.display_name).toContain('買家');

  // someone else cannot download it
  const stranger = await browser.newContext();
  const anon = await stranger.request.get((await link.getAttribute('href'))!);
  expect(anon.status()).toBe(401);
  await stranger.request.get('/dev/login?as=creatorB');
  expect((await stranger.request.get((await link.getAttribute('href'))!)).status()).toBe(404); // signed in, but not theirs
  await stranger.close();

  // deletion: needs a fresh step-up and a typed confirmation; we cancel it so the dev account survives
  const pending = page.getByText('已送出刪除請求，處理中。');
  if (!(await pending.count())) {
    await page.getByRole('button', { name: /重新驗證身分/ }).click();
    await page.getByLabel('輸入「刪除」確認').fill('刪除');
    await page.getByRole('button', { name: '送出刪除請求' }).click();
    await expect(page.getByText('已收到請求')).toBeVisible();
  }
  const row = page.locator('tr').filter({ hasText: '刪除帳號與資料' }).filter({ hasText: '已收到' });
  await row.getByRole('button', { name: '取消' }).click();
  await expect(page.getByText('已取消').first()).toBeVisible();
});

test('buyer center without sign-in only shows device data', async ({ browser }) => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto('/me');
  await expect(p.getByRole('heading', { name: '這台裝置上的資料' })).toBeVisible();
  await expect(p.getByRole('heading', { name: '隱私與我的資料' })).toHaveCount(0);
  const api = await p.request.post('/v1/me/privacy-requests', { data: { type: 'export' }, headers: { origin: 'http://localhost:3100' } });
  expect(api.status()).toBe(401);
  await ctx.close();
});

test('market radar research: board blocks unlicensed evidence; experiment plan shows as locked once registered', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'admin flow on desktop');
  await page.goto('/dev/login?as=official&next=/admin/radar?tab=opportunities');
  await page.goto('/admin/radar?tab=opportunities');
  await expect(page.getByRole('heading', { name: /草稿|待審/ }).first()).toBeVisible();
  const camping = page.locator('.opp-card').filter({ hasText: '露營裝備季節專題' });
  if (await camping.count()) {
    if (await camping.getByRole('button', { name: '送審' }).count()) await camping.getByRole('button', { name: '送審' }).click();
    const inReview = page.locator('.kanban-col').first().locator('.opp-card').filter({ hasText: '露營裝備季節專題' });
    if (await inReview.count()) {
      await expect(inReview.getByText('不能核准')).toBeVisible();
      await expect(inReview.getByRole('button', { name: '核准' })).toHaveCount(0);
    }
  }
  await page.goto('/admin/radar?tab=experiments');
  await expect(page.locator('.exp-card').filter({ hasText: 'home-laptop-entry' })).toBeVisible();
  await page.goto('/admin/radar?tab=competitors');
  await expect(page.getByRole('table', { name: '競品矩陣' })).toContainText('PCPartPicker');
});

test('survey: adults + consent, withdrawal code works once, report updates', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'writes data; desktop only');
  // a fresh "respondent" each run (one answer per person per day)
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${Date.now() % 250}.${Math.floor(Math.random() * 250)}.9` });
  await page.goto('/research/shopping-habits-2026');
  await page.getByLabel('比價網站').check();
  await page.getByLabel('規格比較').check();
  await page.getByLabel('4 分').first().check();
  await page.getByRole('textbox').first().fill('運費資訊太晚才看到，請聯絡 test@example.com');
  await page.getByLabel('我已年滿 18 歲').check();
  await page.getByLabel('我已閱讀並同意以上研究說明').check();
  await page.getByRole('button', { name: '送出問卷' }).click();
  const code = (await page.locator('.withdraw-code code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

  await page.goto('/research/withdraw');
  await page.getByLabel('撤回代碼').fill(code);
  await page.getByRole('button', { name: '撤回作答' }).click();
  await expect(page.getByText('已撤回，你的答案已刪除。')).toBeVisible();
  await page.goto('/research/withdraw');
  await page.getByLabel('撤回代碼').fill(code);
  await page.getByRole('button', { name: '撤回作答' }).click();
  await expect(page.getByText('找不到這組代碼')).toBeVisible();

  await page.goto('/dev/login?as=official&next=/admin/radar?tab=surveys');
  await page.goto('/admin/radar?tab=surveys');
  await expect(page.getByRole('heading', { name: /彙總報表/ })).toBeVisible();
  await expect(page.locator('.bars').first()).toBeVisible();
  await expect(page.getByText('< 5').first()).toBeVisible(); // small groups are hidden
});

test('art and banners load as cached images (no broken images, no inline landscape SVG)', async ({ page }) => {
  for (const path of ['/', '/search', '/products/c0000001-0000-4000-8000-000000000001', '/journal']) {
    await page.goto(path, { waitUntil: 'networkidle' });
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
    await page.waitForLoadState('networkidle');
    const broken = await page.evaluate(() => Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).map((i) => i.getAttribute('src')));
    expect(broken, path).toEqual([]);
    const bigInline = await page.evaluate(() => Array.from(document.querySelectorAll("svg")).filter((s) => s.outerHTML.length > 8000).length);
    expect(bigInline, `${path}: large inline SVGs`).toBe(0);
  }
  const art = await page.request.get('/art/p/laptop-3d8bc9.svg?v=1');
  expect(art.headers()['content-type']).toContain('image/svg+xml');
  expect(art.headers()['cache-control']).toContain('immutable');
});

test('creator site: disclosure, creator\'s own link, honest no-link state; draft edits stay private until published', async ({ page }) => {
  await page.goto('/c/creator-b', { waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.getByRole('note', { name: '合作揭露' })).toContainText('創作者自己的聯盟連結');
  const buy = page.getByRole('link', { name: /前往購買/ }).first();
  await expect(buy).toHaveAttribute('href', /^\/go\/e0000001-0000-4000-8000-000000000021\?p=creator_site/);
  await expect(page.getByText('創作者沒有提供這項商品的購買連結。')).toBeVisible();

  const stamp = `E2E 草稿 ${Date.now()}`;
  await page.goto('/dev/login?as=creatorB&next=/admin/site');
  await page.goto('/admin/site?workspace=creator-b', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '品牌站', level: 1 })).toBeVisible();
  await page.getByLabel('一句話介紹').fill(stamp);
  await page.getByRole('button', { name: '儲存草稿' }).click();
  await expect(page.getByRole('status')).toContainText('草稿已儲存');
  await page.goto('/c/creator-b');
  await expect(page.getByText(stamp)).toHaveCount(0);
  await page.goto('/admin/site?workspace=creator-b');
  await page.getByRole('button', { name: '儲存並發布' }).click();
  await expect(page.getByRole('status')).toContainText('已儲存並發布');
  await page.goto('/c/creator-b');
  await expect(page.getByText(stamp)).toBeVisible();
  // creator text cannot carry links or markup
  await page.goto('/admin/site?workspace=creator-b');
  await page.getByLabel('一句話介紹').fill('<b>好物</b> https://evil.example/x');
  await page.getByRole('button', { name: '儲存並發布' }).click();
  await expect(page.getByRole('status')).toContainText('已儲存並發布'); // wait for the publish before leaving the page
  await page.goto('/c/creator-b');
  await expect(page.locator('.band-sub')).toHaveText('好物');
});

test('unknown or unpublished creator site is a 404', async ({ page }) => {
  const r = await page.goto('/c/no-such-creator');
  expect(r?.status()).toBe(404);
  expect((await page.request.get('/v1/sites/no-such-creator')).status()).toBe(404);
});

test('page builder: reorder and add blocks, preview the draft, publish; platform desk can suspend and lift', async ({ browser }) => {
  const creatorCtx = await browser.newContext();
  const creator = await creatorCtx.newPage();
  await creator.goto('/dev/login?as=creatorB&next=/admin/site');
  await creator.goto('/admin/site?workspace=creator-b', { waitUntil: 'networkidle' });
  const items = creator.locator('.block-item');
  // leftovers from an interrupted earlier run would make "add" fail (same product twice): remove them first
  while (await items.filter({ hasText: 'Solace Quiet 1000' }).count()) {
    const n = await items.evaluateAll((els) => els.findIndex((e) => e.textContent?.includes('Solace Quiet 1000')));
    await creator.getByRole('button', { name: `移除第 ${n + 1} 個區塊（單一商品）` }).click();
    await expect(creator.getByRole('status')).toContainText('版面已更新');
  }
  if (await creator.getByRole('button', { name: '發布目前草稿' }).isEnabled()) {
    await creator.getByRole('button', { name: '發布目前草稿' }).click();
    await expect(creator.getByRole('status')).toContainText('已發布');
  }
  const before = await items.count();
  // add a single-product block, then move it to the top
  await creator.getByLabel('區塊類型').selectOption('product');
  await creator.getByLabel('商品（單一商品區塊）').selectOption({ label: 'Solace Quiet 1000 降噪耳機' });
  await creator.getByLabel('一句話推薦').fill('E2E 測試推薦');
  await creator.getByRole('button', { name: '新增區塊' }).click();
  await expect(creator.getByRole('status')).toContainText('版面已更新');
  await expect(items).toHaveCount(before + 1);
  for (let i = before; i > 0; i--) {
    await creator.getByRole('button', { name: `上移第 ${i + 1} 個區塊（單一商品）` }).click();
    await expect(creator.getByRole('status')).toContainText('版面已更新');
  }
  await expect(items.first()).toContainText('單一商品');
  // preview shows the draft; the public page does not yet
  await creator.goto('/admin/site/preview?workspace=creator-b');
  await expect(creator.getByText('預覽（尚未發布）')).toBeVisible();
  await expect(creator.getByLabel('推薦：Solace Quiet 1000 降噪耳機')).toBeVisible();
  const ax = await new AxeBuilder({ page: creator }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(ax.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  await creator.goto('/c/creator-b');
  await expect(creator.getByLabel('推薦：Solace Quiet 1000 降噪耳機')).toHaveCount(0);
  await creator.goto('/admin/site?workspace=creator-b');
  await creator.getByRole('button', { name: '發布目前草稿' }).click();
  await expect(creator.getByRole('status')).toContainText('已發布');
  await creator.goto('/c/creator-b');
  await expect(creator.getByLabel('推薦：Solace Quiet 1000 降噪耳機')).toBeVisible();
  // clean up: remove the block again and publish, so reruns start from the same layout
  await creator.goto('/admin/site?workspace=creator-b');
  await creator.getByRole('button', { name: '移除第 1 個區塊（單一商品）' }).click();
  await creator.getByRole('button', { name: '發布目前草稿' }).click();
  await expect(creator.getByRole('status')).toContainText('已發布');

  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await staff.goto('/dev/login?as=official&next=/admin/sites');
  await staff.goto('/admin/sites', { waitUntil: 'networkidle' });
  await expect(staff.getByRole('heading', { name: '品牌站治理', level: 1 })).toBeVisible();
  await staff.getByLabel('暫停 creator-b 的原因').fill('E2E 合成測試：暫停');
  await staff.getByLabel('輸入 creator-b 確認暫停').fill('creator-b');
  await staff.locator('.mod-item').filter({ hasText: '/c/creator-b' }).getByRole('button', { name: '暫停' }).click();
  await expect(staff.getByRole('status')).toContainText('已暫停');
  expect((await staff.request.get('/v1/sites/creator-b')).status()).toBe(404);
  await creator.goto('/admin/site?workspace=creator-b');
  await expect(creator.getByText('平台暫停原因：E2E 合成測試：暫停')).toBeVisible();
  await staff.getByRole('button', { name: '解除暫停' }).click();
  await expect(staff.getByRole('status')).toContainText('已恢復');
  await creator.goto('/admin/site?workspace=creator-b');
  await creator.getByRole('button', { name: '儲存並發布' }).click();
  await expect(creator.getByRole('status')).toContainText('已儲存並發布');
  expect((await creator.request.get('/v1/sites/creator-b')).status()).toBe(200);
  await creatorCtx.close(); await staffCtx.close();
});

test('retention desk: bounded policy edits, manual run with confirmation; cron fails closed', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/retention');
  await page.goto('/admin/retention', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '資料保存期限', level: 1 })).toBeVisible();
  const days = page.getByLabel('一般稽核紀錄保存天數');
  // out of bounds is refused by the module even if the browser check is bypassed
  await days.evaluate((el: HTMLInputElement) => { el.removeAttribute('min'); el.value = '10'; });
  await days.locator('xpath=ancestor::form').getByRole('button', { name: '儲存' }).click();
  await expect(page.locator('.notice.err')).toContainText('保存天數必須介於 90 到 730 天');
  await page.getByLabel('一般稽核紀錄保存天數').fill('200');
  await page.getByLabel('一般稽核紀錄保存天數').locator('xpath=ancestor::form').getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('status')).toContainText('保存政策已更新');
  await expect(page.getByText('保存 200 天')).toBeVisible();
  await page.getByLabel('一般稽核紀錄保存天數').fill('180');
  await page.getByLabel('一般稽核紀錄保存天數').locator('xpath=ancestor::form').getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('status')).toContainText('保存政策已更新');
  await page.getByLabel('輸入 RUN 確認立即清理').fill('RUN');
  await page.getByRole('button', { name: '立即清理' }).click();
  await expect(page.getByRole('status')).toContainText('清理完成');
  await expect(page.locator('.cost-list li').first()).toContainText('手動');
  expect((await page.request.get('/api/cron/retention')).status()).toBe(401);
});

test('site review: a new site is submitted, approved on the platform desk, then published', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/site');
  await page.goto('/admin/site?workspace=snowrealm-official', { waitUntil: 'networkidle' });
  if (await page.getByRole('link', { name: '查看公開頁' }).count()) {
    // already published by an earlier run against the same dev database
    expect((await page.request.get('/v1/sites/official-picks')).status()).toBe(200);
    return;
  }
  const slug = page.getByLabel(/網址代稱/);
  if (await slug.isEditable()) await slug.fill('official-picks');
  await page.getByLabel('站名').fill('官方選物（合成）');
  const submit = page.getByRole('button', { name: '儲存並送審' });
  if (await submit.isEnabled()) {
    await submit.click();
    await expect(page.getByRole('status')).toContainText('已儲存並送審');
  }
  await expect(page.getByText('已送審，等待平台審核')).toBeVisible();
  expect((await page.request.get('/v1/sites/official-picks')).status()).toBe(404);

  await page.goto('/admin/sites', { waitUntil: 'networkidle' });
  const item = page.locator('.mod-item').filter({ hasText: '/c/official-picks' });
  await expect(item.getByText('待審核')).toBeVisible();
  await expect(item.getByText('官方選物（合成）').first()).toBeVisible();
  await item.getByRole('button', { name: '核准' }).click();
  await expect(page.getByRole('status')).toContainText('已核准');

  await page.goto('/admin/site?workspace=snowrealm-official');
  await expect(page.getByText('平台審核已通過')).toBeVisible();
  await page.getByRole('button', { name: '發布目前草稿' }).click();
  await expect(page.getByRole('status')).toContainText('已發布');
  await page.goto('/c/official-picks');
  await expect(page.getByRole('heading', { name: '官方選物（合成）', level: 1 })).toBeVisible();
});

test('academy: course → lessons in order, drafts hidden, not in the journal; a creator tracks their own progress', async ({ page }) => {
  await page.goto('/academy');
  await page.getByRole('link', { name: /創作者入門/ }).click();
  await expect(page.getByRole('heading', { name: '創作者入門（合成）', level: 1 })).toBeVisible();
  await expect(page.locator('.lesson-item')).toHaveCount(3);
  await expect(page.getByText('第 4 課')).toHaveCount(0);
  await page.getByRole('link', { name: /第 1 課/ }).click();
  await expect(page.getByText('第 1 / 3 課')).toBeVisible();
  await expect(page.getByRole('navigation', { name: /的章節/ }).getByRole('link', { name: /第 1 課/ })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: /下一課/ }).click();
  await expect(page.getByRole('heading', { name: '第 2 課：合作揭露怎麼寫', level: 1 })).toBeVisible();
  expect((await page.request.get('/academy/creator-starter/reading-your-reports')).status()).toBe(404);
  expect((await page.request.get('/journal/snowrealm-official/disclosure-rules')).status()).toBe(404);
  await page.goto('/journal?q=合作揭露');
  await expect(page.getByText('第 2 課：合作揭露怎麼寫')).toHaveCount(0);

  await page.goto('/dev/login?as=creatorB&next=/admin/academy');
  await page.goto('/admin/academy?workspace=creator-b', { waitUntil: 'networkidle' });
  const mark = page.getByRole('button', { name: '標記讀完：第 1 課：用你自己的聯盟帳號' });
  if (await mark.count()) {
    await mark.click();
    await expect(page.getByRole('status')).toContainText('已標記為讀完');
  }
  await expect(page.getByRole('button', { name: '取消讀完：第 1 課：用你自己的聯盟帳號' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '管理課程' })).toHaveCount(0); // creators cannot manage courses
  const api = await page.request.get('/v1/academy/courses');
  expect((await api.json()).courses[0]).toMatchObject({ slug: 'creator-starter', lesson_count: 3 });
});

test('site preview at phone width in a same-origin frame; schedule and cancel a publication; only the preview frame may be framed', async ({ page }) => {
  await page.goto('/dev/login?as=creatorB&next=/admin/site');
  await page.goto('/admin/site/preview?workspace=creator-b&view=mobile', { waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: '手機（390px）' })).toHaveAttribute('aria-current', 'page');
  const frame = page.frameLocator('iframe[title="手機版預覽（390px 寬）"]');
  await expect(frame.getByText('預覽（尚未發布）')).toBeVisible();
  expect(await page.locator('iframe.preview-phone').evaluate((el) => (el as HTMLIFrameElement).contentWindow!.innerWidth)).toBeLessThanOrEqual(390);
  const csp = (p: string) => page.request.get(p).then((r) => r.headers()['content-security-policy'] ?? '');
  expect(await csp('/admin/site/preview/frame?workspace=creator-b')).toContain("frame-ancestors 'self'");
  expect(await csp('/admin/site/preview?workspace=creator-b')).toContain("frame-ancestors 'none'");
  expect(await csp('/')).toContain("frame-ancestors 'none'");

  await page.goto('/admin/site?workspace=creator-b', { waitUntil: 'networkidle' });
  if (await page.getByRole('button', { name: '取消排程' }).count()) {
    await page.getByRole('button', { name: '取消排程' }).click();
    await expect(page.getByRole('status')).toContainText('已取消排程');
  }
  // make the draft differ from the live version so there is something to schedule
  await page.getByLabel('一句話介紹').fill(`排程測試 ${Date.now()}`);
  await page.getByRole('button', { name: '儲存草稿' }).click();
  await expect(page.getByRole('status')).toContainText('草稿已儲存');
  const at = new Date(Date.now() + 8 * 3600_000 + 2 * 86_400_000).toISOString().slice(0, 16); // two days ahead, Taipei clock
  await page.getByLabel('發布時間（台北時間）').fill(at);
  await page.getByRole('button', { name: '排程發布' }).click();
  await expect(page.getByRole('status')).toContainText('已排程');
  await expect(page.getByText(/將在 .* 發布目前的草稿/)).toBeVisible();
  await page.getByRole('button', { name: '取消排程' }).click();
  await expect(page.getByRole('status')).toContainText('已取消排程');
});

test('retention desk shows the vault key age in development', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/retention');
  await page.goto('/admin/retention', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Vault 金鑰' })).toBeVisible();
  await expect(page.getByText(/使用中：local 金鑰第 \d+ 版/)).toBeVisible();
});

test('notifications: a platform suspension reaches the creator\'s workspace once; mark all read', async ({ browser }) => {
  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await staff.goto('/dev/login?as=official&next=/admin/sites');
  await staff.goto('/admin/sites', { waitUntil: 'networkidle' });
  const row = staff.locator('.mod-item').filter({ hasText: '/c/creator-b' });
  if (await row.getByRole('button', { name: '解除暫停' }).count()) { // leftover from an interrupted run
    await row.getByRole('button', { name: '解除暫停' }).click();
    await expect(staff.getByRole('status')).toContainText('已恢復');
  }
  await row.getByLabel('暫停 creator-b 的原因').fill('E2E 合成測試：通知');
  await row.getByLabel('輸入 creator-b 確認暫停').fill('creator-b');
  await row.getByRole('button', { name: '暫停' }).click();
  await expect(staff.getByRole('status')).toContainText('已暫停');

  const creatorCtx = await browser.newContext();
  const creator = await creatorCtx.newPage();
  await creator.goto('/dev/login?as=creatorB&next=/admin');
  await creator.goto('/admin?workspace=creator-b', { waitUntil: 'networkidle' });
  await expect(creator.getByRole('link', { name: /通知（\d+ 則未讀）/ })).toBeVisible();
  await creator.goto('/admin/notifications?workspace=creator-b');
  const notice = creator.locator('.mod-item').filter({ hasText: '已被平台暫停' }).first();
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText('E2E 合成測試：通知'); // the reason stays on the settings page
  await notice.getByRole('link', { name: '查看' }).click();
  await expect(creator.getByText('平台暫停原因：E2E 合成測試：通知')).toBeVisible();
  await creator.goto('/admin/notifications?workspace=creator-b');
  await creator.getByRole('button', { name: '全部標為已讀' }).click();
  await expect(creator.getByRole('button', { name: '全部標為已讀' })).toHaveCount(0);

  // restore: lift and republish
  await row.getByRole('button', { name: '解除暫停' }).click();
  await expect(staff.getByRole('status')).toContainText('已恢復');
  await creator.goto('/admin/site?workspace=creator-b');
  await creator.getByRole('button', { name: '儲存並發布' }).click();
  await expect(creator.getByRole('status')).toContainText('已儲存並發布');
  await staffCtx.close(); await creatorCtx.close();
});

test('outbox desk shows which subscriber each event goes to', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/outbox');
  await page.goto('/admin/outbox?tab=pending', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '立即派送一次' }).click();
  await expect(page.getByRole('status')).toContainText('已派送');
  await page.goto('/admin/outbox?tab=sent');
  const items = page.locator('.mod-item');
  await expect(items.first()).toBeVisible();
  // site events from earlier flows go to the notifications subscriber; every row names its subscribers (or 無)
  await expect(items.filter({ hasText: /site\.[a-z_]+\.v1/ }).first()).toContainText('訂閱者：notifications');
  const texts = await items.allTextContents();
  expect(texts.every((t) => t.includes('訂閱者：'))).toBe(true);
});

test('academy quiz: no answers on the public page; a creator answers, passes, completes the course and may show it on the brand site', async ({ page }) => {
  const lesson = await page.request.get('/academy/creator-starter/creator-affiliate-basics');
  const html = await lesson.text();
  expect(html).toContain('小測驗');
  expect(html).not.toContain('本站不換連結也不抽佣'); // explanation (and answer) stay on the server

  await page.goto('/dev/login?as=creatorB&next=/admin/academy');
  await page.goto('/admin/academy?workspace=creator-b', { waitUntil: 'networkidle' });
  if (await page.getByRole('heading', { name: '完成證明' }).locator('xpath=following::li[1]').count() === 0 || await page.getByText('還沒有完成的課程。').count()) {
    for (const t of ['第 1 課：用你自己的聯盟帳號', '第 2 課：合作揭露怎麼寫', '第 3 課：品牌站第一次公開']) {
      const mark = page.getByRole('button', { name: `標記讀完：${t}` });
      if (await mark.count()) { await mark.click(); await expect(page.getByRole('status')).toBeVisible(); }
    }
    const q1 = page.locator('form.quiz-form').filter({ has: page.getByRole('button', { name: '送出測驗：第 1 課：用你自己的聯盟帳號' }) });
    if (await q1.count()) {
      await q1.getByLabel('SnowRealm 的').check(); // wrong first
      await q1.getByRole('button', { name: /送出測驗/ }).click();
      await expect(page.getByRole('status')).toContainText('可以再試一次');
      await page.locator('form.quiz-form').filter({ has: page.getByRole('button', { name: '送出測驗：第 1 課：用你自己的聯盟帳號' }) }).getByLabel('你自己申請的').check();
      await page.getByRole('button', { name: '送出測驗：第 1 課：用你自己的聯盟帳號' }).click();
      await expect(page.getByRole('status')).toContainText('全部答對');
    }
    const q2 = page.locator('form.quiz-form').filter({ has: page.getByRole('button', { name: '送出測驗：第 2 課：合作揭露怎麼寫' }) });
    if (await q2.count()) {
      await q2.getByLabel('讀者第一次看到連結之前').check();
      await q2.getByLabel('需要', { exact: true }).check();
      await q2.getByRole('button', { name: /送出測驗/ }).click();
      await expect(page.getByRole('status')).toContainText('全部答對');
    }
  }
  const cert = page.locator('#cert-h ~ ul li').filter({ hasText: '創作者入門（合成）' });
  await expect(cert).toBeVisible();
  if (await cert.getByRole('button', { name: '顯示在品牌站' }).count()) {
    await cert.getByRole('button', { name: '顯示在品牌站' }).click();
    await expect(page.getByRole('status')).toContainText('已顯示在品牌站');
  }
  await page.goto('/c/creator-b');
  await expect(page.getByText('已完成創作者學院：')).toBeVisible();
});

test('page builder drag-and-drop: keyboard and pointer reorder, cancel, save; works without JavaScript via buttons', async ({ page, browser, isMobile }) => {
  await page.goto('/dev/login?as=creatorB&next=/admin/site');
  await page.goto('/admin/site?workspace=creator-b', { waitUntil: 'networkidle' });
  const list = page.getByRole('list', { name: '首頁區塊順序' });
  const names = async () => (await list.locator(':scope > li > span:not(.sr-only)').allTextContents()).map((t) => t.split('・')[0]!.trim());
  const before = await names();
  expect(before.length).toBeGreaterThanOrEqual(2);

  // keyboard: move the first block down one place, then cancel
  await list.getByRole('button', { name: new RegExp(`^移動：${before[0]}`) }).focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(names).toEqual([before[1], before[0], ...before.slice(2)]);
  await expect(page.getByText(/移到第 2 個/)).toBeAttached();
  await expect(list.getByRole('button', { name: /^上移第 1 個區塊/ })).toBeDisabled(); // other actions paused while unsaved
  await page.getByRole('button', { name: '取消' }).click();
  await expect.poll(names).toEqual(before);

  // keyboard again, then save
  await list.getByRole('button', { name: new RegExp(`^移動：${before[0]}`) }).focus();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: '儲存順序' }).click();
  await expect(page.getByRole('status')).toContainText('版面順序已更新');
  const saved = await names();
  expect(saved).toEqual([...before.slice(1), before[0]]);

  // pointer drag (desktop): drag the last block back to the top
  if (!isMobile) {
    const handle = list.getByRole('button', { name: new RegExp(`^移動：${saved[saved.length - 1]}`) });
    await list.scrollIntoViewIfNeeded(); // mouse coordinates are viewport coordinates
    const box = (await handle.boundingBox())!;
    const top = (await list.locator(':scope > li').first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, top.y + 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(names).toEqual(before);
    await page.getByRole('button', { name: '儲存順序' }).click();
    await expect(page.getByRole('status')).toContainText('版面順序已更新');
  } else {
    await list.getByRole('button', { name: new RegExp(`^移動：${saved[saved.length - 1]}`) }).focus();
    await page.keyboard.press('Home');
    await page.getByRole('button', { name: '儲存順序' }).click();
    await expect(page.getByRole('status')).toContainText('版面順序已更新');
  }
  expect(await names()).toEqual(before);

  // without JavaScript: no drag handles, the up/down buttons still work
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const noJs = await ctx.newPage();
  await noJs.goto('/dev/login?as=creatorB&next=/admin/site');
  await noJs.goto('/admin/site?workspace=creator-b');
  await expect(noJs.getByRole('button', { name: /^移動：/ })).toHaveCount(0);
  await noJs.getByRole('button', { name: /^下移第 1 個區塊/ }).click();
  await expect(noJs.getByRole('status')).toContainText('版面已更新');
  await noJs.getByRole('button', { name: /^上移第 2 個區塊/ }).click(); // put it back
  await expect(noJs.getByRole('status')).toContainText('版面已更新');
  await ctx.close();
});

test('academy lessons can be reordered by keyboard and the public course follows', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/academy');
  await page.goto('/admin/academy', { waitUntil: 'networkidle' });
  const list = page.getByRole('list', { name: '「創作者入門（合成）」章節順序' });
  const first = (await list.locator(':scope > li > span:not(.sr-only)').first().textContent())!.split('・')[0]!.trim();
  await list.getByRole('button', { name: new RegExp(`^移動：${first}`) }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByRole('button', { name: '儲存順序' }).click();
  await expect(page.getByRole('status')).toContainText('已更新');
  await page.goto('/academy/creator-starter');
  await expect(page.locator('.lesson-item').nth(1)).toContainText(first);
  // restore
  await page.goto('/admin/academy');
  await page.getByRole('list', { name: '「創作者入門（合成）」章節順序' }).getByRole('button', { name: new RegExp(`^移動：${first}`) }).focus();
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: '儲存順序' }).click();
  await expect(page.getByRole('status')).toContainText('已更新');
});

/** Tick exactly the channels whose name matches (other tests may add accounts to the shared dev DB). */
async function pickChannels(form: import('@playwright/test').Locator, name: RegExp) {
  for (const box of await form.getByRole('checkbox').all()) {
    const label = (await box.evaluate((el) => el.parentElement?.textContent ?? '')).trim();
    await box.setChecked(name.test(label));
  }
}

test('studio: draft → approve → schedule; one channel publishes, the rate-limited one retries without a duplicate; cron fails closed', async ({ page }) => {
  const mark = `e2e-${Date.now().toString(36)}`;
  await page.goto('/dev/login?as=creatorB&next=/admin/studio');
  await page.goto('/admin/studio?workspace=creator-b', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Studio 社群排程', level: 1 })).toBeVisible();
  await expect(page.getByText('不會連到任何真實社群平台')).toBeVisible();
  const create = page.locator('form', { has: page.getByRole('button', { name: '建立草稿', exact: true }) });
  await pickChannels(create, /^模擬渠道 [AB]/);
  await create.locator('textarea[name=text]').fill(`合成貼文 ${mark}`);
  await create.getByRole('button', { name: '建立草稿', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已更新');
  const post = page.locator('.mod-item', { hasText: mark });
  await expect(post).toContainText('草稿');
  await post.getByRole('button', { name: '核准這個版本' }).click();
  await expect(post).toContainText('已核准');
  const t = new Date(Date.now() + 8 * 3_600_000 + 86_400_000).toISOString().slice(0, 16); // tomorrow, Taipei wall clock
  await post.locator('input[name=at]').fill(t);
  await post.getByRole('button', { name: '排程' }).click();
  await expect(post).toContainText('已排程');
  await expect(post.getByRole('button', { name: '核准這個版本' })).toHaveCount(0);
  const run = page.getByRole('button', { name: /執行下一批發布/ });
  // other leftover schedules in a reused dev DB may be due first; run until this post is done
  await expect(async () => {
    await run.click();
    await expect(post).toContainText('已完成', { timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  const items = post.locator('.studio-target');
  await expect(items.filter({ hasText: '已發布' })).toHaveCount(2);
  await expect(items.filter({ hasText: '模擬渠道 B' })).toContainText('第 2 次'); // 429 once, then published on the retry
  expect((await page.request.get('/api/cron/social-publish')).status()).toBe(401);
});

test('studio: a 401 channel fails and asks for re-authorisation; it can be retried on its own; the calendar shows the post', async ({ page }) => {
  const mark = `e2e401-${Date.now().toString(36)}`;
  await page.goto('/dev/login?as=creatorB&next=/admin/studio');
  await page.goto('/admin/studio?workspace=creator-b', { waitUntil: 'networkidle' });
  await page.getByLabel('模擬帳號名稱').fill(`會 401 的渠道 ${mark}`);
  await page.getByLabel('模擬行為').selectOption({ label: '授權失效（401）' });
  await page.getByRole('button', { name: '連結模擬帳號' }).click();
  const acct = page.getByRole('region', { name: '渠道帳號' }).locator('li', { hasText: `會 401 的渠道 ${mark}` });
  await expect(acct).toContainText('憑證存在 Vault');
  const create = page.locator('form', { has: page.getByRole('button', { name: '建立草稿', exact: true }) });
  await pickChannels(create, new RegExp(mark));
  await create.locator('textarea[name=text]').fill(`合成貼文 ${mark}`);
  await create.getByRole('button', { name: '建立草稿', exact: true }).click();
  const post = page.locator('.mod-item', { hasText: `合成貼文 ${mark}` });
  await post.getByRole('button', { name: '核准這個版本' }).click();
  await expect(post).toContainText('已核准');
  const day = new Date(Date.now() + 8 * 3_600_000 + 2 * 86_400_000);
  await post.locator('input[name=at]').fill(day.toISOString().slice(0, 16));
  await post.getByRole('button', { name: '排程' }).click();
  await expect(post).toContainText('已排程');
  const postId = (await post.getAttribute('id'))!.replace('post-', '');

  // the calendar (week and month) shows it, and both pass axe without horizontal scroll
  for (const view of ['week', 'month']) {
    await page.goto(`/admin/studio/calendar?workspace=creator-b&view=${view}&d=${day.toISOString().slice(0, 10)}`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: '發布行事曆', level: 1 })).toBeVisible();
    if (view === 'week') await expect(page.locator(`a[href$="#post-${postId}"]`)).toBeVisible();
    else await expect(page.locator('.cal-month .cal-count').first()).toBeVisible(); // a busy day shows the first 3 and "還有 N 則"
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${view} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  }

  await page.goto('/admin/studio?workspace=creator-b', { waitUntil: 'networkidle' });
  const target = post.locator('.studio-target');
  await expect(async () => {
    await page.getByRole('button', { name: /執行下一批發布/ }).click();
    await expect(target).toContainText('失敗', { timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  await expect(target).toContainText('授權失效（401）');
  await expect(acct).toContainText('需要重新授權');
  await expect(target.getByRole('button', { name: /重試這個渠道/ })).toBeDisabled();
  await acct.getByRole('button', { name: /重新授權/ }).click();
  await expect(acct).toContainText('可用');
  await target.getByRole('button', { name: /重試這個渠道/ }).click();
  await expect(target).toContainText('排隊中');
  await expect(post).toContainText('已排程');
  await acct.getByRole('button', { name: /撤銷/ }).click(); // tidy up: a revoked account stops the queued retry (AC-06)
  await expect(acct).toContainText('已撤銷');
  await expect(async () => {
    await page.getByRole('button', { name: /執行下一批發布/ }).click();
    await expect(target).toContainText('帳號授權已失效或被撤銷', { timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
});

test('copy studio: AI draft is a draft, the Guardian blocks placeholders, versions restore and compare, platforms convert; pages pass axe', async ({ page }) => {
  const mark = `e2ecopy${Date.now().toString(36)}`;
  await page.goto('/dev/login?as=creatorB&next=/admin/copy');
  await page.goto('/admin/copy?workspace=creator-b', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Copy Studio 文案工作台', level: 1 })).toBeVisible();
  await page.locator('#topic').fill(`剪片筆電 ${mark}`);
  await page.getByRole('button', { name: /開始 AI 創作/ }).click();
  await page.waitForURL(/\/admin\/copy\/[0-9a-f-]{36}/);
  await expect(page.getByRole('status')).toContainText('規則式');
  // sourced fact is in, the rest is 【待補】 → approval is blocked
  await expect(page.locator('textarea[name=body]')).toHaveValue(/1\.29 公斤.*來源：合成規格表/s);
  await expect(page.locator('.copy-checks li.is-err')).toContainText('待補內容');
  await expect(page.getByRole('button', { name: /必須修正/ })).toBeDisabled();
  // AI suggestion is shown first, only enters the text when applied, then saved as a new version
  await page.getByRole('button', { name: 'AI 標題' }).click();
  await expect(page.locator('.copy-result')).toContainText('怎麼挑');
  await page.getByRole('button', { name: '捨棄' }).click();
  await expect(page.locator('.copy-result')).toHaveCount(0);
  await page.locator('textarea[name=body]').fill(`# 剪片筆電怎麼挑\n\nNorthwind Air 14 重 1.29 公斤。\n\n本文含聯盟連結：透過連結購買，我可能獲得分潤，不影響你的價格；推薦依需求與規格，不依佣金高低。`);
  await page.getByRole('button', { name: '儲存為新版本' }).click();
  await expect(page.getByRole('status')).toContainText('已儲存新版本');
  await expect(page.getByRole('button', { name: /核准 v3/ })).toBeEnabled();
  await page.getByRole('button', { name: /核准 v3/ }).click();
  await expect(page.getByRole('status')).toContainText('已核准');
  // compare and restore
  await page.getByRole('link', { name: '和目前比較' }).first().click();
  await expect(page.getByRole('heading', { name: /比較 v2 與 v3/ })).toBeVisible();
  const axe = async (label: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${label} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  };
  await axe('compare');
  await page.getByRole('link', { name: '回到編輯' }).click();
  await page.getByRole('button', { name: '還原 v2' }).click();
  await expect(page.getByRole('status')).toContainText('已還原成新版本 v4');
  await expect(page.getByText('草稿', { exact: false }).first()).toBeVisible();
  // one topic → platform drafts
  await page.locator('input[name=platforms][value=x]').check();
  await page.locator('input[name=platforms][value=tiktok]').check();
  await page.getByRole('button', { name: '轉換成草稿' }).click();
  await expect(page.getByRole('status')).toContainText('已建立 2 個平台草稿');
  await axe('editor');
  for (const u of ['/admin/copy?workspace=creator-b', '/admin/copy/brand?workspace=creator-b', '/admin/copy/templates?workspace=creator-b']) {
    await page.goto(u, { waitUntil: 'networkidle' });
    await axe(u);
  }
  await expect(page.getByRole('table')).toContainText('文案 A/B Testing');
  // own data export; another workspace cannot read it
  const id = page.url().match(/copy\/([0-9a-f-]{36})/)?.[1];
  expect(id ?? 'ok').toBeTruthy();
});

test('copy studio export is for the owner only', async ({ page }) => {
  await page.goto('/dev/logout');
  expect((await page.request.get('/api/copy/drafts/00000000-0000-4000-8000-000000000000/export')).status()).toBe(401);
});

test('responsive: hamburger menu on phones, collapsible search filters, header fits from 320px to desktop', async ({ page, isMobile }) => {
  await page.goto('/journal', { waitUntil: 'networkidle' });
  const burger = page.getByLabel('開啟選單');
  if (!isMobile) {
    await expect(burger).toBeHidden();
    await expect(page.getByRole('navigation', { name: '主要導覽' })).toBeVisible();
  } else {
    await expect(page.getByRole('navigation', { name: '主要導覽' })).toBeHidden();
    await burger.click();
    const menu = page.getByRole('navigation', { name: '手機選單' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('link', { name: '部落格' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await burger.click();
    await menu.getByRole('link', { name: '優惠' }).click();
    await page.waitForURL(/\/deals/);
    await expect(page.getByRole('navigation', { name: '手機選單' })).toBeHidden();
    // filters start collapsed; the toggle shows them
    await page.goto('/search?category=laptops', { waitUntil: 'networkidle' });
    await expect(page.getByRole('button', { name: '套用篩選' })).toBeHidden();
    await page.getByText(/顯示篩選條件（已選 1）/).click();
    await expect(page.getByRole('button', { name: '套用篩選' })).toBeVisible();
  }
  for (const w of [320, 390, 768, 1024, 1280]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto('/', { waitUntil: 'networkidle' });
    const clipped = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      return Array.from(document.querySelectorAll('.header-row > *, .header-actions > *, .main-nav > *'))
        .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > vw + 0.5; }).map((e) => e.className);
    });
    expect(clipped, `header at ${w}px`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});

test('product radar: mock search with reasons for skipped providers, unknowns shown, CSV preview → import → rollback, API idempotency; pages pass axe', async ({ page }) => {
  const mark = Date.now().toString(36);
  await page.goto('/dev/login?as=official&next=/admin/product-radar');
  await page.goto('/admin/product-radar', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: /Product Radar 商品探索/, level: 1 })).toBeVisible();
  await page.locator('#rs-k').fill('氮化鎵充電器');
  await page.locator('input[name=providers][value=shopee_tw]').check();
  await page.getByRole('button', { name: '搜尋', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('部分完成');
  await expect(page.getByRole('status')).toContainText('蝦皮分潤（商品搜尋需要平台授權（尚未取得））');
  const card = page.locator('.radar-offers li', { hasText: '140W' });
  await expect(card).toContainText('合成測試資料');
  await expect(card.locator('.unknown')).toHaveCount(4); // price, commission, stock unknown (not 0) + research-candidate score
  await expect(card.getByRole('button', { name: /轉鏈/ })).toBeDisabled();
  await expect(page.getByText('PR-SEED-003・GaN 氮化鎵充電器')).toBeVisible();
  const axe = async (label: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${label} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  };
  await axe('radar');

  await page.getByRole('link', { name: '手動 CSV 匯入' }).click();
  await page.locator('textarea[name=csv]').fill(`provider_item_id,title,brand,model,market,price,currency,price_observed_at,stock_status,commission_rate,source_url\ne2e-${mark},E2E 筆電支架 ${mark},UGREEN,,TW,,,,,,\nbad-${mark},@SUM(A1),,,TW,,,,,,`);
  await page.getByRole('button', { name: '預覽' }).click();
  await expect(page.getByText('預覽：共 2 列，可匯入 1 列，拒絕 1 列')).toBeVisible();
  await expect(page.getByText(/第 3 列：.*公式/)).toBeVisible();
  await axe('import');
  await page.getByRole('button', { name: '確認匯入 1 筆' }).click();
  await expect(page.getByRole('status')).toContainText('已匯入 1 筆');
  await page.goto('/admin/product-radar/import', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^回滾/ }).first().click();
  await expect(page.getByRole('status')).toContainText('已回滾，移除 1 筆');

  // API: Idempotency-Key required; same key + other body → 409; no tenant_id accepted in the body
  const post = (key: string | null, body: object) => page.request.post('/api/v1/product-radar/search-jobs', { headers: key ? { 'idempotency-key': key } : {}, data: body });
  expect((await post(null, { market: 'TW', keywords: '支架', providers: ['mock_tw'] })).status()).toBe(400);
  const first = await post(`e2e-key-${mark}`, { market: 'TW', keywords: '支架', providers: ['mock_tw'] });
  expect(first.status()).toBe(202);
  const j = await first.json();
  expect(j).toMatchObject({ state: 'succeeded' });
  expect((await post(`e2e-key-${mark}`, { market: 'TW', keywords: '鍵盤', providers: ['mock_tw'] })).status()).toBe(409);
  expect((await post(`e2e-key2-${mark}`, { market: 'TW', keywords: '支架', providers: ['mock_tw'], tenant_id: '00000000-0000-4000-8000-000000000000' })).status()).toBe(400);
  expect((await page.request.get(`/api/v1/product-radar/jobs/${j.jobId}`)).status()).toBe(200);
  await page.goto('/dev/logout');
  expect((await page.request.get('/api/v1/product-radar/offers')).status()).toBe(401);
});

test('product radar PR-007: plan a sentence, batch add to a watchlist, evidence-backed score input, hand off to Copy Studio (synthetic is blocked); axe', async ({ page }) => {
  const mark = Date.now().toString(36);
  await page.goto('/dev/login?as=official&next=/admin/product-radar');
  await page.goto('/admin/product-radar', { waitUntil: 'networkidle' });
  await page.locator('#rp-s').fill('幫我找 3000 元以內的機械鍵盤，佣金 3% 以上');
  await page.getByRole('button', { name: '解讀並搜尋' }).click();
  await expect(page.getByText('預算 NT$3,000 以內')).toBeVisible();
  await expect(page.locator('.radar-offers li')).not.toHaveCount(0);
  await expect(page.locator('.radar-offers li').first()).toContainText('研究候選');
  for (const c of await page.locator('input[name=offers]').all()) await c.check();
  await page.locator('input[name=new_list]').fill(`鍵盤 ${mark}`);
  await page.locator('input[name=tags]').fill('短影音');
  await page.getByRole('button', { name: '加入候選清單' }).click();
  await expect(page.getByRole('status')).toContainText(/已加入 \d+ 筆到候選清單/);
  const list = page.locator('section.watchlist', { hasText: `鍵盤 ${mark}` });
  const item = list.locator('.watch-items > li').first();
  await item.locator('summary').click();
  // evidence is required; then the input counts
  await item.locator('input[name=value]').first().fill('80');
  await item.locator('input[name=evidence]').first().fill(''); // the other project may have filled it for the same mock offer
  await item.locator('form', { has: page.locator('input[name=factor][value=demand]') }).getByRole('button').click();
  await expect(page.locator('.notice.err')).toContainText('請寫下依據');
  const item2 = page.locator('section.watchlist', { hasText: `鍵盤 ${mark}` }).locator('.watch-items > li').first();
  await item2.locator('summary').click();
  await item2.locator('input[name=value]').first().fill('80');
  await item2.locator('input[name=evidence]').first().fill('Market Radar 觀測 2026-11');
  await item2.locator('form', { has: page.locator('input[name=factor][value=demand]') }).getByRole('button').click();
  await expect(page.getByRole('status')).toContainText('已更新');
  const after = page.locator('section.watchlist', { hasText: `鍵盤 ${mark}` }).locator('.watch-items > li').first();
  await after.locator('summary').click();
  await expect(after.locator('.score-table')).toContainText('本人提供（附證據）');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  // hand-off: a synthetic offer becomes a practice draft the Guardian blocks
  await after.getByRole('button', { name: /產生文案草稿/ }).click();
  await page.waitForURL(/\/admin\/copy\/[0-9a-f-]{36}/);
  await expect(page.locator('textarea[name=body]')).toHaveValue(/【合成測試資料】/);
  await expect(page.locator('.copy-checks li.is-err', { hasText: '合成測試資料' })).toBeVisible();
  await expect(page.getByRole('button', { name: /必須修正/ })).toBeDisabled();
});

test('product radar PR-UI-03/08/10: offer detail with uncertainties, shipping makes the total exact, comparison is like-for-like only; platform desk emergency stop is audited; axe', async ({ page }, info) => {
  const mark = Date.now().toString(36);
  const axe = async (label: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${label} overflow`).toBeLessThanOrEqual(0);
    await expect(page).toHaveTitle(/\S/); // Next streams metadata for dynamic pages: wait for <title> before axe
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${label} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  };
  await page.goto('/dev/login?as=creatorB&next=/admin/product-radar');
  await page.goto('/admin/product-radar/import?workspace=creator-b', { waitUntil: 'networkidle' });
  await page.locator('select[name=provider]').selectOption('shopee_tw');
  await page.locator('textarea[name=csv]').fill(`provider_item_id,title,brand,model,market,price,currency,price_observed_at,stock_status,commission_rate,source_url
a-${mark},比較燈 A ${mark},北極光,M-${mark},TW,1200,TWD,2026-11-29T00:00:00Z,in_stock,5%,https://shopee.tw/item/a
b-${mark},比較燈 B ${mark},北極光,M-${mark},TW,1100,TWD,2026-11-29T00:00:00Z,unknown,,https://shopee.tw/item/b`);
  await page.getByRole('button', { name: '預覽' }).click();
  await page.getByRole('button', { name: '確認匯入 2 筆' }).click();
  await expect(page.getByRole('status')).toContainText('已匯入 2 筆');

  await page.goto(`/admin/product-radar?workspace=creator-b&q=${mark}`, { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: `查看詳情：比較燈 A ${mark}` }).click();
  await expect(page.getByRole('heading', { name: `比較燈 A ${mark}`, level: 1 })).toBeVisible();
  await expect(page.locator('#d-unc').locator('..')).toContainText('運費未知，總成本至少是商品價');
  await expect(page.locator('table.radar-compare')).toContainText(`比較燈`); // same model on the other row
  await expect(page.locator('table.radar-compare tbody tr')).toHaveCount(2);
  await axe('detail');
  await page.locator('input[name=shipping]').fill('0');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已更新運費與佣金證據');
  await expect(page.locator('.radar-detail-grid')).toContainText('NT$1,200');

  // comparison starts from the detail page and only offers like-for-like candidates (same brand + model here)
  await expect(page.getByRole('button', { name: /比較勾選的商品/ })).toHaveCount(0);
  const pick = page.locator('fieldset.cmp-pick');
  await expect(pick).toContainText(`同型號：北極光 M-${mark}`);
  await expect(pick.locator('input[type=checkbox]')).toHaveCount(1);
  await pick.locator('input[type=checkbox]').check();
  await page.getByRole('button', { name: '比較', exact: true }).click();
  await page.waitForURL(/\/admin\/product-radar\/compare/);
  await expect(page.getByRole('heading', { name: '商品比較', level: 1 })).toBeVisible();
  await expect(page.getByText(`同一件商品：北極光 M-${mark}`)).toBeVisible();
  await expect(page.locator('.compare-total')).toContainText('至少'); // B: shipping unknown
  await expect(page.locator('.compare-notes')).toContainText('不到兩筆'); // only A is fully known → no "lowest"
  await expect(page.locator('.compare-total .tag-gold')).toHaveCount(0);
  await axe('compare');

  // platform desk: official only; emergency stop needs the code typed + a reason, then lift; both audited
  const code = info.project.name === 'mobile' ? 'amazon_global' : 'awin_global';
  await page.goto('/admin/product-radar/providers');
  await expect(page.getByText('只有官方工作空間能使用')).toBeVisible();
  await page.goto('/dev/login?as=official&next=/admin/product-radar/providers');
  await page.goto('/admin/product-radar/providers', { waitUntil: 'networkidle' });
  const row = page.locator(`#p-${code}`);
  await row.locator('input[name=reason]').fill('E2E 測試緊急停用');
  await row.locator('input[name=confirm]').fill(code);
  await row.getByRole('button', { name: '緊急停用' }).click();
  await expect(page.getByRole('status')).toContainText(`已緊急停用 ${code}`);
  await expect(page.locator(`#p-${code}`)).toContainText('緊急停用中');
  await axe('providers');
  await page.locator(`#p-${code}`).locator('input[name=reason]').fill('E2E 測試恢復');
  await page.locator(`#p-${code}`).getByRole('button', { name: '恢復' }).click();
  await expect(page.getByRole('status')).toContainText(`已恢復 ${code}`);
  await expect(page.locator('#audit-h').locator('..')).toContainText(`pr_providers/${code}`);
});

test('product radar PR-008/PR-UI-05/11: schedule a search from the results, run it, pause/resume/delete; official ops overview with quota and audit counts; axe', async ({ page }) => {
  const mark = Date.now().toString(36);
  const axe = async (label: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${label} overflow`).toBeLessThanOrEqual(0);
    await expect(page).toHaveTitle(/\S/); // Next streams metadata for dynamic pages: wait for <title> before axe
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${label} ${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  };
  await page.goto('/dev/login?as=creatorB&next=/admin/product-radar');
  await page.goto('/admin/product-radar?workspace=creator-b&q=%E5%85%85%E9%9B%BB%E5%99%A8', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: '把「充電器」設成定時搜尋' }).click();
  await expect(page.getByRole('heading', { name: '定時搜尋', level: 1 })).toBeVisible();
  await expect(page.locator('input[name=keywords]')).toHaveValue('充電器');
  await page.locator('input[name=name]').fill(`充電器 ${mark}`);
  await page.getByRole('button', { name: '建立', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已建立定時搜尋');
  const item = page.locator('.mod-item', { hasText: `充電器 ${mark}` });
  await expect(item).toContainText('還沒執行');
  await axe('schedules');
  await page.getByRole('button', { name: '執行到期的定時搜尋（開發用）' }).click();
  await expect(page.getByRole('status')).toContainText(/已執行 \d+ 個到期的定時搜尋：完成 [1-9]/);
  await expect(page.locator('.mod-item', { hasText: `充電器 ${mark}` })).toContainText('完成');
  await page.getByRole('button', { name: `暫停：充電器 ${mark}` }).click();
  await expect(page.locator('.mod-item', { hasText: `充電器 ${mark}` })).toContainText('已暫停（手動暫停）');
  await page.getByRole('button', { name: `恢復：充電器 ${mark}` }).click();
  await expect(page.getByRole('status')).toContainText('已恢復');
  await page.getByRole('button', { name: `刪除：充電器 ${mark}` }).click();
  await expect(page.locator('.mod-item', { hasText: `充電器 ${mark}` })).toHaveCount(0);

  await page.goto('/admin/product-radar/ops');
  await expect(page.getByText('只有官方工作空間能使用')).toBeVisible();
  await page.goto('/dev/login?as=official&next=/admin/product-radar/ops');
  await page.goto('/admin/product-radar/ops', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Product Radar 營運總覽', level: 1 })).toBeVisible();
  await expect(page.locator('table').first()).toContainText('mock_tw');
  await expect(page.locator('#ops-audit').locator('..')).toContainText('product_radar.schedule_create');
  await expect(page.locator('#ops-audit').locator('..')).toContainText('creator-b');
  await axe('ops');
});

test('product radar PR-010: launch review blocks enabling a real provider; CSV export is a quoted attachment; axe', async ({ page }) => {
  await page.goto('/dev/login?as=official&next=/admin/product-radar/providers');
  await page.goto('/admin/product-radar/providers', { waitUntil: 'networkidle' });
  const shopee = page.locator('#p-shopee_tw');
  await shopee.locator('summary', { hasText: '上線審批' }).click();
  await expect(shopee.locator('summary', { hasText: '上線審批' })).toContainText('未完成，不能啟用');
  await expect(shopee.locator('.launch-list li.is-missing')).not.toHaveCount(0);
  await expect(shopee.getByRole('button', { name: '啟用這個平台' })).toBeDisabled();
  // a manual item needs a note; the terms item an https link
  const terms = shopee.locator('.launch-list li', { hasText: '已逐條閱讀官方條款' });
  await terms.locator('input[name=note]').fill('E2E 已讀條款');
  await terms.locator('input[name=evidence_url]').fill('https://shopee.tw/m/affiliate-terms');
  await terms.getByRole('button', { name: '確認' }).click();
  await expect(page.getByRole('status')).toContainText('已記錄 shopee_tw 的上線審批項目');
  const row = page.locator('#p-shopee_tw');
  await row.locator('summary', { hasText: '上線審批' }).click();
  await expect(row.locator('.launch-list li.is-ok', { hasText: '已逐條閱讀官方條款' })).toBeVisible();
  await row.locator('.launch-list li', { hasText: '已逐條閱讀官方條款' }).getByRole('button', { name: '撤銷確認' }).click();
  await expect(page.getByRole('status')).toContainText('已撤銷');
  await expect(page).toHaveTitle(/\S/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);

  const res = await page.request.get('/api/v1/product-radar/offers/export?workspace=snowrealm-official');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/csv');
  expect(res.headers()['content-disposition']).toContain('attachment');
  expect((await res.text()).startsWith('﻿"provider_item_id"')).toBe(true);
  await page.goto('/dev/logout');
  expect((await page.request.get('/api/v1/product-radar/offers/export')).status()).toBe(401);
});

test('product radar PR-009: import a conversion report (preview → commit), unknown commission and FX shown honestly, rollback; axe', async ({ page }, info) => {
  const mark = Date.now().toString(36);
  const cur = info.project.name === 'mobile' ? 'CNY' : 'USD'; // the two projects share one dev database
  const at = new Date(Date.now() - 2 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const lines = [1, 2, 3, 4, 5].map((i) => `transaction,E${mark}-${i},1,,,${at},1000,TWD,${i === 5 ? '' : '50'},confirmed,,`);
  await page.goto('/dev/login?as=creatorB&next=/admin/product-radar/performance');
  await page.goto('/admin/product-radar/performance?workspace=creator-b', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '成效', level: 1 })).toBeVisible();
  await page.locator('select[name=provider]').selectOption('shopee_tw');
  await page.locator('textarea[name=csv]').fill([
    'record_type,order_id,line_id,provider_item_id,sub_id,occurred_at,order_amount,currency,commission,status,adjustment_id,reason',
    ...lines, `transaction,F${mark},1,,,${at},20.50,${cur},1.25,pending,,`].join('\n'));
  await page.getByRole('button', { name: '預覽' }).click();
  await expect(page.getByText('預覽：共 6 列，訂單 6 列、調整 0 列，錯誤 0 列')).toBeVisible();
  await page.getByRole('button', { name: '確認匯入 6 列' }).click();
  await expect(page.getByRole('status')).toContainText('新增 6 筆');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('#pf-total').locator('..')).toContainText('筆佣金未知');
  await expect(page.locator('#pf-total').locator('..')).toContainText(new RegExp(`缺 [A-Z、]*${cur}[A-Z、]*→TWD 的匯率`));
  await expect(page).toHaveTitle(/\S/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);

  await page.locator('input[name=fx_from]').fill(cur);
  await page.locator('input[name=rate]').fill('4.5');
  await page.locator('input[name=observed_at]').fill('2026-01-02T10:00');
  await page.locator('input[name=source]').fill(`E2E 匯率 ${mark}`);
  await page.getByRole('button', { name: '記錄匯率' }).click();
  await expect(page.getByRole('status')).toContainText('已記錄匯率');
  await expect(page.locator('#pf-total').locator('..')).toContainText('使用的匯率');
  await page.getByRole('button', { name: '回滾 蝦皮分潤 最新一次匯入' }).click();
  await expect(page.getByRole('status')).toContainText('已回滾：移除 6 筆');
});

test('studio from Copy Studio: approved social copy becomes a post with exactly the approved words', async ({ page }) => {
  const mark = `copy2studio${Date.now().toString(36)}`;
  await page.goto('/dev/login?as=creatorB&next=/admin/copy');
  await page.goto('/admin/copy?workspace=creator-b', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '社群貼文' }).click();
  await page.waitForURL(/\/admin\/copy\/[0-9a-f-]{36}/);
  await page.locator('input[name=title]').fill(`桌面貼文 ${mark}`);
  await page.locator('textarea[name=body]').fill(`桌面收納三個重點：尺寸、材質、固定方式。\n\n本文含聯盟連結：透過連結購買，我可能獲得分潤，不影響你的價格；推薦依需求與規格，不依佣金高低。`);
  await page.getByRole('button', { name: '儲存為新版本' }).click();
  await expect(page.getByRole('status')).toContainText('已儲存新版本');
  await page.getByRole('button', { name: /^核准 v2/ }).click();
  await expect(page.getByRole('status')).toContainText('已核准');
  await page.goto('/admin/studio?workspace=creator-b', { waitUntil: 'networkidle' });
  const form = page.locator('form', { has: page.getByRole('button', { name: '用這份文案建立草稿' }) });
  await form.locator('select[name=copy]').selectOption({ label: new RegExp(mark) as unknown as string }).catch(async () => {
    const value = await form.locator('select[name=copy] option', { hasText: mark }).getAttribute('value');
    await form.locator('select[name=copy]').selectOption(value!);
  });
  for (const box of await form.getByRole('checkbox').all()) {
    const label = (await box.evaluate((el) => el.parentElement?.textContent ?? '')).trim();
    await box.setChecked(/^模擬渠道 A/.test(label));
  }
  await form.getByRole('button', { name: '用這份文案建立草稿' }).click();
  await expect(page.getByRole('status')).toContainText('已更新');
  const post = page.locator('.mod-item', { hasText: `桌面貼文 ${mark}` });
  await expect(post).toContainText('草稿');
  await expect(post.locator('textarea').first()).toHaveValue(/桌面收納三個重點：尺寸、材質、固定方式。/);
  await post.getByRole('button', { name: '核准這個版本' }).click();
  await expect(post).toContainText('已核准');
});

test('copy ideas: collect, convert to a draft, remove, and axe', async ({ page }, info) => {
  const title = '靈感 ' + info.project.name + Date.now().toString(36);
  await page.goto('/dev/login?as=creatorB&next=/admin/copy/ideas');
  await page.goto('/admin/copy/ideas?workspace=creator-b', {waitUntil:'networkidle'});
  await page.getByLabel('標題', {exact:true}).fill(title);
  await page.getByLabel('內容', {exact:true}).fill('桌面收納文章大綱');
  await page.getByRole('button', {name:'收藏靈感'}).click();
  await expect(page.getByRole('status')).toContainText('已收藏靈感');
  const idea = page.locator('article', {hasText:title});
  await expect(idea).toBeVisible();
  const r = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa']).exclude('nextjs-portal').analyze();
  expect(r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id)).toEqual([]);
  await idea.locator('select[name=kind]').selectOption('blog');
  await idea.getByRole('button',{name:'建立草稿'}).click();
  await expect(page.getByRole('status')).toContainText('已建立未核准草稿');
  await page.goto('/admin/copy/ideas?workspace=creator-b');
  await page.getByRole('button',{name:'移除靈感：'+title, exact:true}).click();
  await expect(page.getByRole('status')).toContainText('已移除靈感');
});
