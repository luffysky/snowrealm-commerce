import { createHash } from 'node:crypto';
import { TEMPLATE_SNAPSHOT } from './seed-survey-templates.ts';
import type { Db } from './client.ts';
import { IDS } from './seed.ts';

const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const RADAR_IDS = { source: (n: number) => id('f0000004', n), observation: (n: number) => id('f0000005', n), event: (n: number) => id('f0000006', n) } as const;

type Src = { n: number; key: string; name: string; kind: string; url: string | null; markets: string[]; access: string; license: string;
  internal?: boolean; pub?: boolean; derived?: boolean; notes: string; terms?: string };

/**
 * Source + licence matrix (SR-009). Statuses are deliberately conservative: only our own anonymous
 * events and our own affiliate reports are approved; everything else waits for a legal review.
 */
export const RADAR_SOURCES: Src[] = [
  { n: 1, key: 'first-party-events', name: '本站匿名事件', kind: 'first_party', url: null, markets: ['TW'], access: 'import', license: 'approved',
    internal: true, pub: true, derived: true, notes: '本站去識別化點擊、收藏事件；不含個資。公開時須註明「本站資料，非銷量」。' },
  { n: 2, key: 'affiliate-reports', name: '聯盟成效報表（合成匯入）', kind: 'affiliate_report', url: null, markets: ['TW'], access: 'import', license: 'approved',
    internal: true, derived: true, notes: '各聯盟平台報表只供內部研究；公開顯示需各平台條款允許，目前關閉。' },
  { n: 3, key: 'google-trends', name: 'Google Trends', kind: 'search_trends', url: 'https://trends.google.com/', markets: ['TW', 'US', 'JP'], access: 'manual', license: 'pending',
    notes: '只能人工查詢與登錄；引用與再利用範圍待法務確認。' },
  { n: 4, key: 'search-console', name: 'Google Search Console', kind: 'search_trends', url: 'https://search.google.com/search-console', markets: ['TW'], access: 'api', license: 'pending',
    notes: '需要正式網域驗證後才有本站資料（站點尚未上線）。' },
  { n: 5, key: 'keyword-planner', name: 'Google Ads 關鍵字規劃工具', kind: 'search_trends', url: 'https://ads.google.com/', markets: ['TW', 'US'], access: 'manual', license: 'unknown',
    notes: '需要廣告帳號；數值為區間估計，不可當作精確搜尋量。' },
  { n: 6, key: 'tiktok-creative-center', name: 'TikTok Creative Center', kind: 'platform_trends', url: 'https://ads.tiktok.com/business/creativecenter/', markets: ['TW', 'US'], access: 'manual', license: 'unknown',
    notes: '只做靈感參考；未確認可否重製或公開引用。' },
  { n: 7, key: 'pinterest-trends', name: 'Pinterest Trends', kind: 'platform_trends', url: 'https://trends.pinterest.com/', markets: ['US'], access: 'manual', license: 'unknown',
    notes: '目前只開放部分市場；台灣資料不可用。' },
  { n: 8, key: 'amazon-best-sellers', name: 'Amazon Best Sellers', kind: 'bestseller', url: 'https://www.amazon.com/gp/bestsellers', markets: ['US', 'JP'], access: 'none', license: 'restricted',
    notes: '不爬取。榜單與價格的顯示需依 Associates／PA-API 條款，取得授權前一律關閉（SR-007）。' },
  { n: 9, key: 'tw-open-data', name: '政府資料開放平臺・主計總處', kind: 'official_stats', url: 'https://data.gov.tw/', markets: ['TW'], access: 'import', license: 'pending',
    terms: 'https://data.gov.tw/license', notes: '政府資料開放授權條款；註明出處即可再利用，待法務確認版本後核准。' },
  { n: 10, key: 'mic', name: '資策會 MIC', kind: 'industry_report', url: 'https://mic.iii.org.tw/', markets: ['TW'], access: 'manual', license: 'restricted',
    notes: '付費報告，只能依購買授權內部引用，不得公開轉載數字。' },
  { n: 11, key: 'nrf', name: 'NRF（美國零售聯合會）', kind: 'industry_report', url: 'https://nrf.com/research', markets: ['US'], access: 'manual', license: 'pending',
    notes: '公開新聞稿可引用摘要；完整報告需會員授權。' },
  { n: 12, key: 'dhl-ecommerce', name: 'DHL E-Commerce Trends', kind: 'industry_report', url: 'https://www.dhl.com/', markets: ['TW', 'US'], access: 'manual', license: 'unknown',
    notes: '跨境電商趨勢報告；引用條款未確認。' },
];

type Obs = { n: number; src: number; cat: string | null; metric: string; value: string; unit: string; sample: number | null; denom: string | null;
  from: string; to: string; method: string; status: 'draft' | 'verified' };
export const RADAR_OBSERVATIONS: Obs[] = [
  { n: 1, src: 1, cat: 'laptops', metric: '外連點擊（合成）', value: '1284', unit: '次', sample: null, denom: '本站全部外連點擊', from: '2026-11-01', to: '2026-11-27',
    method: '去重後的外連點擊；排除已知機器人；不是銷量', status: 'verified' },
  { n: 2, src: 1, cat: 'outdoor', metric: '外連點擊（合成）', value: '642', unit: '次', sample: null, denom: '本站全部外連點擊', from: '2026-11-01', to: '2026-11-27',
    method: '去重後的外連點擊；排除已知機器人；不是銷量', status: 'verified' },
  { n: 3, src: 1, cat: null, metric: '願望清單加入（合成）', value: '318', unit: '次', sample: null, denom: '訪客本機清單，回報為匿名事件', from: '2026-11-01', to: '2026-11-27',
    method: '同一瀏覽器同一商品只計一次', status: 'verified' },
  { n: 4, src: 2, cat: 'laptops', metric: '聯盟轉換率（合成）', value: '2.4', unit: '%', sample: 1284, denom: '同期外連點擊', from: '2026-11-01', to: '2026-11-27',
    method: '報表轉換數／點擊數；退款前', status: 'verified' },
  { n: 5, src: 3, cat: 'outdoor', metric: '搜尋熱度「露營」（合成）', value: '72', unit: '指數 0–100', sample: null, denom: null, from: '2026-10-01', to: '2026-11-27',
    method: '人工登錄；來源授權待確認，不可公開', status: 'draft' },
];

type Ev = { n: number; slug: string; name: string; kind: string; from: string; to: string; themes: string[]; notes?: string };
/** Candidate dates for TW. A reviewer confirms each against an official announcement before Studio uses it. */
export const RADAR_EVENTS: Ev[] = [
  { n: 1, slug: 'double-11', name: '雙十一', kind: 'shopping_festival', from: '2026-11-11', to: '2026-11-11', themes: ['deals'] },
  { n: 2, slug: 'black-friday', name: '黑色星期五', kind: 'shopping_festival', from: '2026-11-27', to: '2026-11-27', themes: ['deals'] },
  { n: 3, slug: 'cyber-monday', name: 'Cyber Monday', kind: 'shopping_festival', from: '2026-11-30', to: '2026-11-30', themes: ['deals'] },
  { n: 4, slug: 'double-12', name: '雙十二', kind: 'shopping_festival', from: '2026-12-12', to: '2026-12-12', themes: ['deals'] },
  { n: 5, slug: 'christmas', name: '聖誕節', kind: 'holiday', from: '2026-12-25', to: '2026-12-25', themes: ['gifts:holiday', 'gifts:exchange'] },
  { n: 6, slug: 'new-year', name: '元旦', kind: 'holiday', from: '2027-01-01', to: '2027-01-01', themes: ['deals'] },
  { n: 7, slug: 'lunar-new-year', name: '農曆新年', kind: 'holiday', from: '2027-02-06', to: '2027-02-06', themes: ['gifts:thanks'],
    notes: '連假範圍以行政院人事行政總處公告為準' },
  { n: 8, slug: 'valentines', name: '情人節', kind: 'holiday', from: '2027-02-14', to: '2027-02-14', themes: ['gifts:birthday'] },
  { n: 9, slug: 'mothers-day', name: '母親節', kind: 'holiday', from: '2027-05-09', to: '2027-05-09', themes: ['gifts:thanks'] },
  { n: 10, slug: '618', name: '618 購物節', kind: 'shopping_festival', from: '2027-06-18', to: '2027-06-18', themes: ['deals'] },
  { n: 11, slug: 'prime-day', name: 'Prime Day 類活動', kind: 'platform_sale', from: '2027-07-01', to: '2027-07-31', themes: ['deals'],
    notes: '各平台尚未公布日期，暫以整月表示' },
  { n: 12, slug: 'fathers-day', name: '父親節', kind: 'holiday', from: '2027-08-08', to: '2027-08-08', themes: ['gifts:thanks'] },
  { n: 13, slug: 'back-to-school', name: '開學季', kind: 'season', from: '2027-08-15', to: '2027-09-05', themes: ['deals'] },
  { n: 14, slug: 'double-9', name: '99 購物節', kind: 'shopping_festival', from: '2027-09-09', to: '2027-09-09', themes: ['deals'] },
  { n: 15, slug: 'double-10', name: '1010 購物節', kind: 'shopping_festival', from: '2027-10-10', to: '2027-10-10', themes: ['deals'] },
  { n: 16, slug: 'halloween', name: '萬聖節', kind: 'holiday', from: '2027-10-31', to: '2027-10-31', themes: ['gifts:exchange'] },
  { n: 17, slug: 'double-11', name: '雙十一', kind: 'shopping_festival', from: '2027-11-11', to: '2027-11-11', themes: ['deals'] },
  { n: 18, slug: 'black-friday', name: '黑色星期五', kind: 'shopping_festival', from: '2027-11-26', to: '2027-11-26', themes: ['deals'] },
];

/** Idempotent: also fills Market Radar on databases seeded before migration 0008. */
export async function seedMarketRadar(db: Db): Promise<boolean> {
  const t = await db.query('select 1 from tenants where id = $1', [IDS.tenants.official]);
  if (!t.rows.length) return false;
  const has = await db.query<{ n: number }>('select count(*)::int as n from research_sources');
  if ((has.rows[0]?.n ?? 0) > 0) { await seedResearch(db); return false; }
  await db.transaction(async (q) => {
    for (const s of RADAR_SOURCES) {
      const ok = s.license === 'approved';
      await q.query(
        `insert into research_sources (id, tenant_id, key, name, kind, url, markets, access_method, license_status, allow_internal, allow_public_display, allow_derived,
           legal_owner, terms_url, reviewed_by, reviewed_at, next_review_at, notes)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [RADAR_IDS.source(s.n), IDS.tenants.official, s.key, s.name, s.kind, s.url, s.markets, s.access, s.license, !!s.internal, !!s.pub, !!s.derived,
          '官方營運（合成）', s.terms ?? null, ok ? IDS.users.official : null, ok ? '2026-11-20T00:00:00Z' : null, ok ? '2027-05-20' : '2026-12-31', s.notes]);
    }
    for (const o of RADAR_OBSERVATIONS) {
      const v = o.status === 'verified';
      await q.query(
        `insert into market_observations (id, tenant_id, source_id, market_id, category_slug, metric, value, unit, sample_size, denominator, period_start, period_end,
           region, method, status, verified_by, verified_at, created_by)
         values ($1,$2,$3,'TW',$4,$5,$6,$7,$8,$9,$10,$11,'台灣',$12,$13,$14,$15,$16)`,
        [RADAR_IDS.observation(o.n), IDS.tenants.official, RADAR_IDS.source(o.src), o.cat, o.metric, o.value, o.unit, o.sample, o.denom, o.from, o.to, o.method,
          o.status, v ? IDS.users.official : null, v ? '2026-11-28T00:00:00Z' : null, IDS.users.official]);
    }
    for (const e of RADAR_EVENTS) {
      await q.query(
        `insert into calendar_events (id, tenant_id, market_id, slug, name, kind, starts_on, ends_on, timezone, themes, notes)
         values ($1,$2,'TW',$3,$4,$5,$6,$7,'Asia/Taipei',$8,$9)`,
        [RADAR_IDS.event(e.n), IDS.tenants.official, e.slug, e.name, e.kind, e.from, e.to, e.themes, e.notes ?? '依官方公告核對日期']);
    }
  });
  await seedResearch(db);
  return true;
}

/** Competitor candidates from SPEC §03. Only the learning direction is filled; everything else is to be researched. */
export const COMPETITOR_SEED: Array<[string, string | null, string, string]> = [
  ['Google Shopping', 'https://shopping.google.com/', '搜尋與比價', '搜尋與比價；我們加深度工具、證據與跨市場差異'],
  ['BigGo', 'https://biggo.com.tw/', '搜尋與比價', '台灣比價習慣與商城覆蓋；我們加總成本與規格證據'],
  ['飛比價格', 'https://feebee.com.tw/', '搜尋與比價', '比價與降價通知；我們加未知費用標示與來源追溯'],
  ['Wirecutter', 'https://www.nytimes.com/wirecutter/', '評測內容', '評測方法、原創與商業揭露'],
  ['PCPartPicker', 'https://pcpartpicker.com/', '工具', '相容性、組裝清單、價格來源'],
  ['Pinterest', 'https://www.pinterest.com/', '靈感與社群', '靈感探索'],
  ['什麼值得買', 'https://www.smzdm.com/', '靈感與社群', '優惠與內容社群'],
  ['LTK', 'https://www.shopltk.com/', '創作者導購', '創作者推薦頁；本站不抽創作者佣金'],
  ['ShopMy', 'https://shopmy.us/', '創作者導購', '品牌經營與創作者合作；本站不抽創作者佣金'],
];

/** Idempotent research seed: competitor candidates, two opportunities, one draft experiment (all synthetic). */
export async function seedResearch(db: Db): Promise<boolean> {
  await seedSurveys(db);
  const has = await db.query<{ n: number }>('select count(*)::int as n from competitors');
  if ((has.rows[0]?.n ?? 0) > 0) return false;
  await db.transaction(async (q) => {
    for (const [name, url, segment, learning] of COMPETITOR_SEED) {
      await q.query(`insert into competitors (tenant_id, name, url, segment, learning) values ($1,$2,$3,$4,$5)`, [IDS.tenants.official, name, url, segment, learning]);
    }
    const opp = async (n: number, title: string, hyp: string, cat: string | null, ev: string[], sc: [number, number, number, number], aff: string, cost: string) => {
      const [demand, fit, effort, risk] = sc;
      await q.query(
        `insert into research_opportunities (id, tenant_id, title, hypothesis, market_id, category_slug, evidence_refs, demand, fit, effort, risk, score, score_version,
           cost_note, affiliate_status, content_hash, created_by)
         values ($1,$2,$3,$4,'TW',$5,$6,$7,$8,$9,$10,$11,'opp-score-v1',$12,$13,$14,$15)`,
        [id('f0000007', n), IDS.tenants.official, title, hyp, cat, ev, demand, fit, effort, risk, demand * 2 + fit * 2 - effort - risk, cost, aff,
          `seed-${n}`, IDS.users.official]);
    };
    await opp(1, '筆電選購：用途導向的比較入口（合成）', '筆電是本站外連點擊最多的分類；若首頁提供「依用途選筆電」入口，筆電分類的外連點擊率會提高。', 'laptops',
      [RADAR_IDS.observation(1), RADAR_IDS.observation(4)], [4, 5, 2, 2], 'approved', '開發約 3 人日；沿用既有規格資料');
    await opp(2, '露營裝備季節專題（合成）', '入秋後露營相關搜尋上升，季節專題可提高戶外分類的回訪。', 'outdoor',
      [RADAR_IDS.observation(5)], [3, 3, 2, 3], 'unknown', '內容 2 篇＋商品整理；搜尋熱度證據來源授權未確認');
    await q.query(
      `insert into experiments (tenant_id, key, opportunity_id, hypothesis, audience, market_id, variants, primary_metric, min_sample_per_variant, starts_on, ends_on, stop_rule, budget_minor, currency)
       values ($1,'home-laptop-entry',$2,$3,$4,'TW',$5,$6,400,'2026-12-15','2027-01-15',$7,0,'TWD')`,
      [IDS.tenants.official, id('f0000007', 1),
        '首頁加入「依用途選筆電」入口後，筆電分類的外連點擊率高於對照組（合成計畫）。',
        '台灣成年訪客，首頁瀏覽者，隨機分組',
        ['對照組（現行首頁）', '用途入口'],
        '筆電分類外連點擊率（每次首頁瀏覽）',
        '任一組跳出率比對照組高 20% 以上，或出現技術錯誤影響分組，就立即停止']);
  });
  return true;
}

/**
 * Synthetic survey data: the consumer template opened with 12 made-up responses, and the creator
 * interview guide as a draft. Templates are duplicated here (db must not depend on market-radar);
 * a test keeps the question ids in sync.
 */
export const SEED_SURVEY_ANSWERS: Array<Record<string, unknown>> = [
  { q1: '比價網站', q2: ['規格比較', '含運費的總成本'], q3: 5, q5: 'NT$30 以下', q6: 2, q7: '每月數次' },
  { q1: '綜合電商站內搜尋', q2: ['真實使用評價'], q3: 4, q5: '不願意付費', q6: 1, q7: '每週' },
  { q1: '比價網站', q2: ['含運費的總成本', '優惠期限'], q3: 5, q4: '運費要到結帳才知道（合成）', q5: 'NT$30–99', q6: 3, q7: '每月數次' },
  { q1: '社群或朋友推薦', q2: ['真實使用評價', '規格比較'], q3: 3, q5: '不願意付費', q6: 1, q7: '每月一次' },
  { q1: '比價網站', q2: ['規格比較', '相容性'], q3: 4, q4: '規格欄位名稱每家都不一樣（合成）', q5: 'NT$30 以下', q6: 3, q7: '每月數次' },
  { q1: '綜合電商站內搜尋', q2: ['含運費的總成本'], q3: 5, q5: '不願意付費', q6: 2, q7: '每週' },
  { q1: '比價網站', q2: ['規格比較', '含運費的總成本', '真實使用評價'], q3: 4, q5: 'NT$30 以下', q6: 2, q7: '每月數次' },
  { q1: '綜合電商站內搜尋', q2: ['優惠期限'], q3: 3, q5: '不願意付費', q6: 1, q7: '每月一次' },
  { q1: '比價網站', q2: ['含運費的總成本', '規格比較'], q3: 5, q4: '優惠券規則看不懂（合成）', q5: 'NT$30–99', q6: 4, q7: '每週' },
  { q1: '綜合電商站內搜尋', q2: ['真實使用評價', '含運費的總成本'], q3: 4, q5: '不願意付費', q6: 1, q7: '每月數次' },
  { q1: '比價網站', q2: ['相容性', '規格比較'], q3: 4, q5: 'NT$30 以下', q6: 3, q7: '更少' },
  { q1: '綜合電商站內搜尋', q2: ['含運費的總成本'], q3: 5, q4: '同一商品不同賣家說明不一致（合成）', q5: '不願意付費', q6: 2, q7: '每月數次' },
];

export async function seedSurveys(db: Db): Promise<boolean> {
  const has = await db.query<{ n: number }>('select count(*)::int as n from surveys');
  if ((has.rows[0]?.n ?? 0) > 0) return false;
  await db.transaction(async (q) => {
    const sid = id('f0000008', 1);
    await q.query(
      `insert into surveys (id, tenant_id, key, kind, template, title, intro, consent_version, questions, target_responses, min_group_size, market_id, state, opens_at, closes_at, created_by)
       values ($1,$2,'shopping-habits-2026','survey','consumer-shopping-v1',$3,$4,$5,$6,300,5,'TW','open','2026-11-20T00:00:00Z','2027-01-31T15:59:59Z',$7)`,
      [sid, IDS.tenants.official, '購物比價習慣調查（合成）', TEMPLATE_SNAPSHOT.consumer.intro, TEMPLATE_SNAPSHOT.consentVersion,
        JSON.stringify(TEMPLATE_SNAPSHOT.consumer.questions), IDS.users.official]);
    let n = 0;
    for (const a of SEED_SURVEY_ANSWERS) {
      n++;
      await q.query(`insert into survey_responses (tenant_id, survey_id, answers, consent_version, submitter_hash, withdraw_hash) values ($1,$2,$3,$4,$5,$6)`,
        [IDS.tenants.official, sid, JSON.stringify(a), TEMPLATE_SNAPSHOT.consentVersion, `seed-respondent-${String(n).padStart(4, '0')}`,
          createHash('sha256').update(`seed-withdraw-${n}`).digest('hex')]);
    }
    await q.query(
      `insert into surveys (id, tenant_id, key, kind, template, title, intro, consent_version, questions, target_responses, min_group_size, market_id, created_by)
       values ($1,$2,'creator-interviews-2026','interview','creator-interview-v1',$3,$4,$5,$6,20,3,'TW',$7)`,
      [id('f0000008', 2), IDS.tenants.official, '創作者訪談（合成）', TEMPLATE_SNAPSHOT.creator.intro, TEMPLATE_SNAPSHOT.consentVersion,
        JSON.stringify(TEMPLATE_SNAPSHOT.creator.questions), IDS.users.official]);
  });
  return true;
}
