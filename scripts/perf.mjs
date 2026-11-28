#!/usr/bin/env node
/**
 * Core Web Vitals + load smoke test against a running production build.
 *   pnpm build && PGLITE_DIR=<tmp dir> pnpm --filter @sr/discover exec next start -p 3200
 *   node scripts/perf.mjs http://localhost:3200 [--channel chrome] [--seconds 20] [--concurrency 16]
 * Lab numbers on one machine with an embedded database and synthetic data: use them to compare
 * builds and catch regressions, not as field (CrUX) values.
 */
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? 'http://localhost:3200').replace(/\/$/, '');
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const channel = opt('channel', process.env.PW_CHANNEL || undefined);
const seconds = Number(opt('seconds', 20));
const concurrency = Number(opt('concurrency', 16));
const runs = Number(opt('runs', 3)); // lab TBT is noisy: report the median of several loads

const PAGES = ['/', '/search', '/search?category=laptops', '/journal', '/journal/snowrealm-official/laptop-buying-guide-2026', '/deals', '/calendar', '/tools/pc-builder'];
const BUDGET = { lcp: 2500, cls: 0.1, tbt: 200, fcp: 1800, ttfb: 800 };

// ── Core Web Vitals (lab) ────────────────────────────────────────────────
const OBSERVE = () => {
  const v = (window.__vitals = { lcp: 0, cls: 0, tbt: 0, fcp: 0 });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) v.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) v.tbt += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') v.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
};

async function vitals(profile) {
  const browser = await chromium.launch({ channel });
  const ctx = await browser.newContext(profile === 'mobile'
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
    : { viewport: { width: 1440, height: 900 } });
  const out = [];
  for (const path of PAGES) {
    const samples = [];
    for (let run = 0; run < runs; run++) samples.push(await measure(ctx, profile, path));
    const med = (k) => { const v = samples.map((x) => x[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
    out.push({ path, lcp: med('lcp'), cls: med('cls'), tbt: med('tbt'), fcp: med('fcp'), ttfb: med('ttfb'), kb: med('kb'), jsKb: med('jsKb'), tbtRange: `${Math.min(...samples.map((x) => x.tbt))}–${Math.max(...samples.map((x) => x.tbt))}` });
  }
  await browser.close();
  return out;
}

async function measure(ctx, profile, path) {
  {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    if (profile === 'mobile') {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await cdp.send('Network.enable');
      // "slow 4G"-like: 150 ms RTT, 1.6 Mbps down, 750 kbps up
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
    }
    await page.addInitScript(OBSERVE);
    let bytes = 0, js = 0;
    page.on('response', async (r) => {
      const len = Number(r.headers()['content-length'] ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length;
      bytes += len;
      if ((r.headers()['content-type'] ?? '').includes('javascript')) js += len;
    });
    await page.goto(base + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: n.responseStart }; });
    const v = await page.evaluate(() => window.__vitals);
    await page.close();
    return { lcp: Math.round(v.lcp), cls: Math.round(v.cls * 1000) / 1000, tbt: Math.round(v.tbt), fcp: Math.round(v.fcp), ttfb: Math.round(nav.ttfb), kb: Math.round(bytes / 1024), jsKb: Math.round(js / 1024) };
  }
}

// ── load ─────────────────────────────────────────────────────────────────
const TARGETS = ['/', '/search', '/search?category=laptops&sort=price_asc', '/journal', '/v1/products?market=TW&per_page=12', '/v1/deals?market=TW', '/v1/calendar?market=TW', '/journal/snowrealm-official/laptop-buying-guide-2026'];
async function load() {
  const lat = new Map(TARGETS.map((t) => [t, []]));
  let errors = 0, done = 0;
  const end = Date.now() + seconds * 1000;
  // warm up once so first-compile/cold-cache costs don't count
  for (const t of TARGETS) await fetch(base + t).then((r) => r.arrayBuffer()).catch(() => {});
  const worker = async (w) => {
    let i = w;
    while (Date.now() < end) {
      const t = TARGETS[i++ % TARGETS.length];
      const s = performance.now();
      try {
        const r = await fetch(base + t, { headers: { 'x-forwarded-for': `10.9.${w}.${i % 250}` } });
        await r.arrayBuffer();
        if (r.status >= 500 || r.status === 429) errors++;
      } catch { errors++; }
      lat.get(t).push(performance.now() - s);
      done++;
    }
  };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, (_, w) => worker(w)));
  const elapsed = (performance.now() - t0) / 1000;
  const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0); };
  const all = [...lat.values()].flat();
  return {
    total: done, rps: Math.round(done / elapsed), errors, p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99),
    byTarget: TARGETS.map((t) => ({ target: t, n: lat.get(t).length, p50: pct(lat.get(t), 50), p95: pct(lat.get(t), 95) })),
  };
}

const mark = (v, b) => (v <= b ? '✓' : '✗');
const desktop = await vitals('desktop');
const mobile = await vitals('mobile');
const l = await load();
const table = (rows) => ['| 頁面 | LCP | CLS | TBT（範圍） | FCP | TTFB | 傳輸 KB（JS） |', '|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| \`${r.path}\` | ${r.lcp} ms ${mark(r.lcp, BUDGET.lcp)} | ${r.cls} ${mark(r.cls, BUDGET.cls)} | ${r.tbt} ms ${mark(r.tbt, BUDGET.tbt)}（${r.tbtRange}） | ${r.fcp} ms | ${r.ttfb} ms | ${r.kb}（${r.jsKb}） |`)].join('\n');
const md = `## 量測結果（${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC）

每頁載入 ${runs} 次取中位數。預算：LCP ≤ ${BUDGET.lcp} ms、CLS ≤ ${BUDGET.cls}、TBT ≤ ${BUDGET.tbt} ms（TBT 是實驗室用來代替 INP 的指標）。

### 桌面（1440×900，不限速）
${table(desktop)}

### 手機（390×844，CPU 降速 4 倍、慢速 4G：150 ms RTT、1.6 Mbps）
${table(mobile)}

### 負載（${concurrency} 個同時連線、${seconds} 秒、先暖機）
- 請求 ${l.total}、約 ${l.rps} req/s、錯誤（5xx／429／連線失敗）${l.errors}
- 延遲 p50 ${l.p50} ms・p95 ${l.p95} ms・p99 ${l.p99} ms

| 端點 | 次數 | p50 | p95 |
|---|---|---|---|
${l.byTarget.map((t) => `| \`${t.target}\` | ${t.n} | ${t.p50} ms | ${t.p95} ms |`).join('\n')}
`;
console.log(md);
const fail = [...desktop, ...mobile].filter((r) => r.lcp > BUDGET.lcp || r.cls > BUDGET.cls || r.tbt > BUDGET.tbt).length + (l.errors ? 1 : 0);
process.exitCode = fail ? 1 : 0;
