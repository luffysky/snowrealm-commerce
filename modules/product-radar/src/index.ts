import { createHash } from 'node:crypto';
import { parseCsv } from '@sr/affiliate';
import { ProblemError } from '@sr/contracts';
import { minorToDecimal, parseDecimalToMinor } from '@sr/contracts/money';
import type { Queryable } from '@sr/db';
import { ProviderError, type AffiliateAdapter, type ProductQuery, type ProviderErrorCode, type RawOffer } from './adapter.ts';

export * from './adapter.ts';
export * from './score.ts';
export * from './planner.ts';
export * from './watchlists.ts';
export * from './detail.ts';
export * from './admin.ts';
export * from './schedules.ts';
export * from './security.ts';
export * from './launch.ts';
export * from './conversions.ts';
import { isSafeExternalUrl, toCsv } from './security.ts';
import { recomputeScores } from './watchlists.ts';
import { RUBRIC_VERSION } from './score.ts';

/**
 * Product Radar (Addendum V1.2.1, PR-002..PR-004A). Runs inside withTenant: seeds, offers, jobs and imports are the
 * workspace's own rows. The provider registry and policy gate are platform data the runtime can only read. Unknown is
 * never zero: a missing price, commission or stock stays null and is shown as unknown.
 */
type Ctx = { tenantId: string; userId: string };
const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);
const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

// ── provider registry & policy gate ──
export type Capability = 'search' | 'get_offer' | 'create_link' | 'import_feed' | 'fetch_conversions' | 'manual_csv';
export const CAPABILITY_LABEL: Record<Capability, string> = {
  search: '商品搜尋', get_offer: '商品詳情', create_link: '官方轉鏈', import_feed: 'Feed 匯入', fetch_conversions: '成交報表', manual_csv: '手動 CSV 匯入',
};
export const ELIGIBILITY_LABEL = { UNKNOWN: '未知', PENDING: '審核中', VERIFIED: '已驗證', DENIED: '不符資格', EXPIRED: '已過期' } as const;
export interface ProviderRow {
  code: string; name: string; market: string; kind: string; official_url: string | null; eligibility: keyof typeof ELIGIBILITY_LABEL;
  eligibility_note: string; enabled: boolean; emergency_disabled: boolean; policy_version: string;
  capabilities: Record<Capability, 'unsupported' | 'auth_required' | 'enabled'>;
  policy: { channel_rules: string; ai_use: string; cross_tenant_reuse: boolean; cache_ttl_hours: number | null } | null;
}

export async function listProviders(q: Queryable): Promise<ProviderRow[]> {
  const ps = (await q.query<Omit<ProviderRow, 'capabilities' | 'policy'>>(
    `select code, name, market, kind, official_url, eligibility, eligibility_note, enabled, emergency_disabled, policy_version from pr_providers order by sort, code`)).rows;
  const caps = (await q.query<{ provider_code: string; capability: Capability; status: ProviderRow['capabilities'][Capability] }>(`select provider_code, capability, status from pr_capabilities`)).rows;
  const pols = (await q.query<{ provider_code: string; version: string; channel_rules: string; ai_use: string; cross_tenant_reuse: boolean; cache_ttl_hours: number | null }>(
    `select provider_code, version, channel_rules, ai_use, cross_tenant_reuse, cache_ttl_hours from pr_provider_policies`)).rows;
  return ps.map((p) => ({
    ...p,
    capabilities: Object.fromEntries(caps.filter((c) => c.provider_code === p.code).map((c) => [c.capability, c.status])) as ProviderRow['capabilities'],
    policy: pols.find((x) => x.provider_code === p.code && x.version === p.policy_version) ?? null,
  }));
}

/** The policy gate: every capability is checked on its own; a disabled or unauthorised provider never runs. */
export async function gate(q: Queryable, provider: string, capability: Capability): Promise<{ ok: true } | { ok: false; code: ProviderErrorCode; message: string }> {
  const p = (await q.query<{ enabled: boolean; emergency_disabled: boolean; status: string | null }>(
    `select p.enabled, p.emergency_disabled, c.status from pr_providers p left join pr_capabilities c on c.provider_code = p.code and c.capability = $2 where p.code = $1`,
    [provider, capability])).rows[0];
  if (!p) return { ok: false, code: 'UNSUPPORTED', message: '不認得的平台' };
  if (p.emergency_disabled) return { ok: false, code: 'DISABLED', message: '平台已被緊急停用' };
  if (p.status === 'unsupported' || !p.status) return { ok: false, code: 'UNSUPPORTED', message: `平台不支援${CAPABILITY_LABEL[capability]}` };
  if (p.status === 'auth_required') return { ok: false, code: 'AUTH_REQUIRED', message: `${CAPABILITY_LABEL[capability]}需要平台授權（尚未取得）` };
  if (!p.enabled && capability !== 'manual_csv') return { ok: false, code: 'DISABLED', message: '平台尚未啟用' };
  return { ok: true };
}

/** Converting a discovered offer into an affiliate link needs the platform's own link API, which no provider has yet. */
export async function requestLink(q: Queryable, offerId: string): Promise<never> {
  const o = (await q.query<{ provider_code: string; synthetic: boolean }>(`select provider_code, synthetic from pr_offers where id = $1`, [offerId])).rows[0];
  if (!o) throw new ProblemError('not_found', 'offer not found');
  if (o.synthetic) throw new ProblemError('rule_violation', '合成測試資料不能轉成聯盟連結');
  const g = await gate(q, o.provider_code, 'create_link');
  throw new ProblemError('rule_violation', g.ok ? '轉鏈尚未實作' : g.message);
}

// ── research seeds (PR-SEED-001..006) ──
export interface SeedRow { id: string; seed_code: string; category: string; brand_candidates: string[]; keywords_by_locale: Record<string, string>;
  spec_dimensions: string[]; content_angles: string[]; search_entries: Array<{ label: string; url: string | null; note?: string }>; status: string; source_type: string; offers: number }
export async function listSeeds(q: Queryable, keyword?: string): Promise<SeedRow[]> {
  const k = keyword?.trim() ? `%${keyword.trim().slice(0, 50)}%` : null;
  return (await q.query<SeedRow>(
    `select s.id, s.seed_code, s.category, s.brand_candidates, s.keywords_by_locale, s.spec_dimensions, s.content_angles, s.search_entries, s.status, s.source_type,
            (select count(*)::int from pr_offers o where o.seed_id = s.id) as offers
       from product_research_seeds s
      where $1::text is null or s.category ilike $1 or s.keywords_by_locale::text ilike $1 or array_to_string(s.brand_candidates, ' ') ilike $1 or s.seed_code ilike $1
      order by s.seed_code`, [k])).rows;
}

// ── search jobs ──
export interface SearchInput { market: string; keywords: string; providers: string[]; currency?: string | null; minCommissionRate?: number | null; includeUnknownCommission?: boolean; maxResults?: number }
function normQuery(i: SearchInput): Required<SearchInput> {
  const keywords = String(i.keywords ?? '').normalize('NFC').replace(/[\u0000-\u001F<>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!keywords) throw new ProblemError('bad_request', '請輸入關鍵字');
  if (Array.from(keywords).length > 100) throw new ProblemError('bad_request', '關鍵字最多 100 字');
  if (!['TW', 'CN', 'GLOBAL'].includes(i.market)) throw new ProblemError('bad_request', 'unknown market');
  const providers = [...new Set((i.providers ?? []).map(String))].sort();
  if (!providers.length || providers.length > 12) throw new ProblemError('bad_request', '請選擇 1–12 個平台');
  const min = i.minCommissionRate === null || i.minCommissionRate === undefined || Number.isNaN(Number(i.minCommissionRate)) ? null : Number(i.minCommissionRate);
  if (min !== null && (min < 0 || min > 1)) throw new ProblemError('bad_request', '最低佣金率要介於 0 與 1 之間');
  const maxResults = Math.max(1, Math.min(50, Math.round(Number(i.maxResults ?? 30))));
  return { market: i.market, keywords, providers, currency: i.currency ? String(i.currency).toUpperCase().slice(0, 3) : null, minCommissionRate: min,
    includeUnknownCommission: i.includeUnknownCommission !== false, maxResults };
}
/** Validates and normalises a search query (also used to store a scheduled search). */
export const normalizeSearchInput = normQuery;
const hashOf = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

export interface JobResult { job_id: string; state: string; provider_errors: Array<{ provider: string; code: string; message: string }>; result_count: number; reused: boolean }

/**
 * Creates and runs a search job (mock adapters answer at once). Idempotent on the key: the same key with the same query
 * returns the first job; the same key with a different query is a conflict (409). The tenant comes from the context.
 */
export async function createSearchJob(q: Queryable, ctx: Ctx, input: SearchInput, idempotencyKey: string, adapters: Record<string, AffiliateAdapter>): Promise<JobResult> {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(idempotencyKey)) throw new ProblemError('bad_request', 'Idempotency-Key 格式不正確');
  const query = normQuery(input);
  const qh = hashOf(query);
  const prev = (await q.query<{ id: string; query_hash: string; state: string; provider_errors: JobResult['provider_errors']; result_count: number }>(
    `select id, query_hash, state, provider_errors, result_count from pr_search_jobs where idempotency_key = $1`, [idempotencyKey])).rows[0];
  if (prev) {
    if (prev.query_hash !== qh) throw new ProblemError('conflict', '同一個 Idempotency-Key 用在不同的查詢');
    return { job_id: prev.id, state: prev.state, provider_errors: prev.provider_errors, result_count: prev.result_count, reused: true };
  }
  const jobId = (await q.query<{ id: string }>(`insert into pr_search_jobs (tenant_id, idempotency_key, query_hash, query, state, requested_by) values ($1,$2,$3,$4,'running',$5) returning id`,
    [ctx.tenantId, idempotencyKey, qh, JSON.stringify(query), ctx.userId])).rows[0]!.id;
  const errors: JobResult['provider_errors'] = [];
  let found = 0, okProviders = 0;
  for (const provider of query.providers) {
    const g = await gate(q, provider, 'search');
    if (!g.ok) { errors.push({ provider, code: g.code, message: g.message }); continue; }
    const adapter = adapters[provider];
    if (!adapter) { errors.push({ provider, code: 'UNSUPPORTED', message: '沒有這個平台的 adapter' }); continue; }
    // platform rate limit (PR-008): one request per provider call, counted atomically; refused when the hour or 24 h is used up
    if (!(await q.query<{ ok: boolean }>(`select pr_take_quota($1) as ok`, [provider])).rows[0]?.ok) {
      errors.push({ provider, code: 'RATE_LIMITED', message: '平台請求額度已用完（每小時或 24 小時上限），稍後再試' });
      continue;
    }
    try {
      const rows = await adapter.search({ market: query.market, keywords: query.keywords, currency: query.currency, maxResults: query.maxResults } satisfies ProductQuery);
      for (const r of rows) await upsertOffer(q, ctx, provider, r, { origin: 'mock' });
      found += rows.length; okProviders++;
    } catch (e) {
      // never pass raw upstream messages through
      errors.push({ provider, code: e instanceof ProviderError ? e.code : 'STALE_DATA', message: e instanceof ProviderError ? e.message : '平台暫時無法使用' });
    }
  }
  const state = errors.length === 0 ? 'succeeded' : okProviders > 0 ? 'partial_success' : 'failed';
  await q.query(`update pr_search_jobs set state = $2, provider_errors = $3, result_count = $4, finished_at = now() where id = $1`, [jobId, state, JSON.stringify(errors), found]);
  if (found) await recomputeScores(q, ctx);
  await audit(q, ctx, 'product_radar.search', `pr_search_jobs/${jobId}`);
  return { job_id: jobId, state, provider_errors: errors, result_count: found, reused: false };
}

async function upsertOffer(q: Queryable, ctx: Ctx, provider: string, r: RawOffer, o: { origin: 'mock' | 'csv'; importId?: string }): Promise<boolean> {
  const synthetic = o.origin === 'mock';
  const seed = (await q.query<{ id: string }>(
    `select id from product_research_seeds where $1 ilike '%' || category || '%' or keywords_by_locale::text ilike '%' || split_part($1, ' ', 1) || '%' limit 1`,
    [r.title.replace(/（合成）/g, '').trim()])).rows[0]?.id ?? null;
  const args = [ctx.tenantId, provider, r.provider_item_id, seed, o.importId ?? null, r.title, r.brand, r.model, r.market, r.price_minor === null ? null : r.price_minor.toString(),
    r.currency, r.price_observed_at, r.stock_status, r.commission_rate, r.source_url, synthetic ? 'synthetic' : 'user_provided', o.origin, synthetic];
  if (synthetic) {
    await q.query(
      `insert into pr_offers (tenant_id, provider_code, provider_item_id, seed_id, import_id, title, brand, model, market, price_minor, currency, price_observed_at, stock_status,
         commission_rate, source_url, rights, origin, synthetic)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       on conflict (tenant_id, provider_code, provider_item_id) do update set price_minor = excluded.price_minor, currency = excluded.currency,
         price_observed_at = excluded.price_observed_at, stock_status = excluded.stock_status, commission_rate = excluded.commission_rate, fetched_at = now()`, args);
    return true;
  }
  const ins = await q.query(
    `insert into pr_offers (tenant_id, provider_code, provider_item_id, seed_id, import_id, title, brand, model, market, price_minor, currency, price_observed_at, stock_status,
       commission_rate, source_url, rights, origin, synthetic)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) on conflict (tenant_id, provider_code, provider_item_id) do nothing returning id`, args);
  return ins.rows.length > 0;
}

export async function getSearchJob(q: Queryable, id: string) {
  const j = (await q.query<{ id: string; state: string; query: SearchInput; provider_errors: JobResult['provider_errors']; result_count: number; created_at: string; finished_at: string | null }>(
    `select id, state, query, provider_errors, result_count, created_at, finished_at from pr_search_jobs where id = $1`, [id])).rows[0];
  if (!j) throw new ProblemError('not_found', 'job not found');
  return { ...j, created_at: iso(j.created_at)!, finished_at: iso(j.finished_at) };
}
export async function listSearchJobs(q: Queryable, limit = 10) {
  return (await q.query<{ id: string; state: string; query: SearchInput; provider_errors: JobResult['provider_errors']; result_count: number; created_at: string }>(
    `select id, state, query, provider_errors, result_count, created_at from pr_search_jobs order by created_at desc limit $1`, [limit])).rows.map((j) => ({ ...j, created_at: iso(j.created_at)! }));
}

// ── offers ──
export interface OfferRow {
  id: string; provider_code: string; provider_name: string; provider_item_id: string; seed_code: string | null; title: string; brand: string | null; model: string | null;
  market: string; price_minor: string | null; currency: string | null; price_observed_at: string | null; stock_status: string; commission_rate: number | null;
  commission_verified: boolean; source_url: string | null; rights: string; origin: string; synthetic: boolean; fetched_at: string; expires_at: string | null;
  /** the price is older than the provider policy's cache time: show it as "needs refresh" */
  stale: boolean;
  /** creator-internal opportunity score (null = research candidate, coverage below 60%) */
  score: number | null; coverage: number | null; score_reason: string | null;
}
export interface OfferFilter { keywords?: string; market?: string; provider?: string; minCommissionRate?: number | null; includeUnknownCommission?: boolean;
  /** budget in major units of the offer currency; unknown prices are kept unless includeUnknownPrice is false */
  maxPrice?: number | null; includeUnknownPrice?: boolean; cursor?: string | null; limit?: number }

/** Cursor-paged offers. Unknown commission is listed separately-able: kept unless the filter asks to drop unknowns. */
export async function listOffers(q: Queryable, f: OfferFilter = {}): Promise<{ items: OfferRow[]; next_cursor: string | null }> {
  const limit = Math.max(1, Math.min(100, f.limit ?? 30));
  let cur: { t: string; id: string } | null = null;
  if (f.cursor) { try { cur = JSON.parse(Buffer.from(f.cursor, 'base64url').toString()); } catch { throw new ProblemError('bad_request', 'bad cursor'); } }
  const kw = f.keywords?.trim() ? `%${f.keywords.trim().slice(0, 100)}%` : null;
  const min = f.minCommissionRate ?? null;
  const rows = (await q.query<OfferRow & { commission_rate: string | null; score: string | null; coverage: string | null }>(
    `select o.id, o.provider_code, p.name as provider_name, o.provider_item_id, s.seed_code, o.title, o.brand, o.model, o.market, o.price_minor::text as price_minor, o.currency,
            o.price_observed_at, o.stock_status, o.commission_rate, o.commission_verified, o.source_url, o.rights, o.origin, o.synthetic, o.fetched_at, o.expires_at,
            sc.score, sc.coverage, sc.reason as score_reason,
            coalesce(o.price_observed_at < now() - make_interval(hours => pol.cache_ttl_hours), false) as stale
       from pr_offers o join pr_providers p on p.code = o.provider_code left join product_research_seeds s on s.id = o.seed_id
       left join pr_provider_policies pol on pol.provider_code = p.code and pol.version = p.policy_version
       left join pr_opportunity_scores sc on sc.offer_id = o.id and sc.rubric_version = $9
      where ($1::text is null or o.title ilike $1 or o.brand ilike $1 or o.model ilike $1 or s.category ilike $1)
        and ($2::text is null or o.market = $2) and ($3::text is null or o.provider_code = $3)
        and ($4::numeric is null or o.commission_rate >= $4 or (o.commission_rate is null and $5))
        and ($6::timestamptz is null or (o.fetched_at, o.id) < ($6::timestamptz, $7::uuid))
        and ($10::numeric is null or o.price_minor <= $10 * 100 or (o.price_minor is null and $11))
      order by o.fetched_at desc, o.id desc limit $8`,
    [kw, f.market ?? null, f.provider ?? null, min, f.includeUnknownCommission !== false, cur?.t ?? null, cur?.id ?? null, limit + 1, RUBRIC_VERSION,
      f.maxPrice ?? null, f.includeUnknownPrice !== false])).rows;
  const page = rows.slice(0, limit).map((r) => ({ ...r, commission_rate: r.commission_rate === null ? null : Number(r.commission_rate),
    score: r.score === null ? null : Number(r.score), coverage: r.coverage === null ? null : Number(r.coverage),
    price_observed_at: iso(r.price_observed_at), fetched_at: iso(r.fetched_at)!, expires_at: iso(r.expires_at) }));
  const last = page[page.length - 1];
  return { items: page, next_cursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ t: last.fetched_at, id: last.id })).toString('base64url') : null };
}

// ── manual CSV import (preview → commit → rollback) ──
export const CSV_MAPPING_VERSION = 'pr-csv-v1';
export const CSV_HEADERS = ['provider_item_id', 'title', 'brand', 'model', 'market', 'price', 'currency', 'price_observed_at', 'stock_status', 'commission_rate', 'source_url'] as const;
const MAX_BYTES = 512 * 1024, MAX_ROWS = 1000;
/** A spreadsheet treats a cell starting with these as a formula (CSV injection). */
const FORMULA = /^[=+\-@\t\r]/;

export interface CsvPreview { file_hash: string; total: number; valid: RawOffer[]; rejected: Array<{ line: number; reason: string }>; duplicates_in_file: number }

export function parseOfferCsv(text: string): CsvPreview {
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new ProblemError('bad_request', '檔案超過 512 KB');
  const clean = text.replace(/^﻿/, '');
  const table = parseCsv(clean).filter((r) => r.some((c) => c.trim()));
  const header = table[0]?.map((h) => h.trim());
  if (!header || CSV_HEADERS.some((h, i) => header[i] !== h)) throw new ProblemError('bad_request', `欄位要依序為：${CSV_HEADERS.join(',')}`);
  if (table.length - 1 > MAX_ROWS) throw new ProblemError('bad_request', `一次最多 ${MAX_ROWS} 列`);
  const valid: RawOffer[] = [], rejected: CsvPreview['rejected'] = [], seen = new Set<string>();
  let dup = 0;
  table.slice(1).forEach((cells, idx) => {
    const line = idx + 2;
    const raw = Object.fromEntries(CSV_HEADERS.map((h, i) => [h, cells[i] ?? ''])) as Record<(typeof CSV_HEADERS)[number], string>;
    const bad = (reason: string) => rejected.push({ line, reason });
    const inj = CSV_HEADERS.find((h) => FORMULA.test(raw[h]) && !(h === 'price' && /^-?\d/.test(raw[h])));
    if (inj) return bad(`欄位 ${inj} 以 = + - @ 開頭，可能是試算表公式，已拒絕`);
    const r = Object.fromEntries(CSV_HEADERS.map((h) => [h, raw[h].trim()])) as typeof raw;
    if (!/^[A-Za-z0-9._:-]{1,80}$/.test(r.provider_item_id)) return bad('provider_item_id 只能是英數與 . _ : -（最多 80 字）');
    if (seen.has(r.provider_item_id)) { dup++; return bad('同一個檔案裡重複的 provider_item_id'); }
    if (!r.title || Array.from(r.title).length > 200 || /[<>]/.test(r.title)) return bad('title 必填、最多 200 字、不能含 < >');
    // one line only: a newline or a bidi/control character in a title, brand or model could forge headings in a draft
    const ctrl = (['title', 'brand', 'model'] as const).find((h) => /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/.test(r[h]));
    if (ctrl) return bad(`${ctrl} 不能含換行或隱藏的控制字元`);
    if (Array.from(r.brand).length > 60 || Array.from(r.model).length > 80) return bad('brand 最多 60 字、model 最多 80 字');
    if (!['TW', 'CN', 'GLOBAL'].includes(r.market)) return bad('market 要是 TW、CN 或 GLOBAL');
    let price: bigint | null = null, currency: string | null = null, observed: string | null = null;
    if (r.price) {
      if (!/^[A-Z]{3}$/.test(r.currency)) return bad('有價格時 currency 必須是三碼幣別（例如 TWD）');
      try { price = parseDecimalToMinor(r.price, r.currency); } catch { return bad('price 不是有效金額，或幣別不支援'); }
      if (price < 0n) return bad('price 不能是負數');
      const t = new Date(r.price_observed_at);
      if (!r.price_observed_at || Number.isNaN(t.getTime())) return bad('有價格時要附上 price_observed_at（價格觀測時間）');
      currency = r.currency; observed = t.toISOString();
    } else if (r.currency || r.price_observed_at) return bad('沒有價格時，currency 與 price_observed_at 要留空（未知不是 0）');
    const stock = r.stock_status || 'unknown';
    if (!['unknown', 'in_stock', 'out_of_stock'].includes(stock)) return bad('stock_status 要是 unknown、in_stock 或 out_of_stock');
    let rate: number | null = null;
    if (r.commission_rate) {
      const pct = r.commission_rate.endsWith('%');
      const n = Number(r.commission_rate.replace('%', ''));
      if (!Number.isFinite(n)) return bad('commission_rate 不是數字');
      rate = pct ? n / 100 : n;
      if (rate < 0 || rate > 1) return bad('commission_rate 要介於 0–1（或 0%–100%）');
    }
    if (r.source_url && !isSafeExternalUrl(r.source_url)) return bad('source_url 只接受公開的 https 網址（不能有帳號密碼、IP 位址、內部主機或非 443 埠）');
    seen.add(r.provider_item_id);
    valid.push({ provider_item_id: r.provider_item_id, title: r.title, brand: r.brand || null, model: r.model || null, market: r.market, price_minor: price, currency,
      price_observed_at: observed, stock_status: stock as RawOffer['stock_status'], commission_rate: rate, source_url: r.source_url || null });
  });
  return { file_hash: createHash('sha256').update(clean.replace(/\r\n/g, '\n').trim()).digest('hex'), total: table.length - 1, valid, rejected, duplicates_in_file: dup };
}

export interface ImportResult { import_id: string; imported: number; duplicates: number; rejected: number }
/** Commits a CSV (parsed again on the server; the preview is never trusted). The same file twice is refused, not double-counted. */
export async function importOfferCsv(q: Queryable, ctx: Ctx, provider: string, text: string): Promise<ImportResult> {
  const g = await gate(q, provider, 'manual_csv');
  if (!g.ok) throw new ProblemError('rule_violation', g.message);
  const pv = parseOfferCsv(text);
  if ((await q.query(`select 1 from pr_imports where provider_code = $1 and file_hash = $2`, [provider, pv.file_hash])).rows.length) {
    throw new ProblemError('conflict', '這個檔案已經匯入過了（同一份內容不會重複計算）');
  }
  if (!pv.valid.length) throw new ProblemError('bad_request', '沒有可以匯入的資料列');
  const importId = (await q.query<{ id: string }>(
    `insert into pr_imports (tenant_id, provider_code, file_hash, mapping_version, rejected_count, rejected, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [ctx.tenantId, provider, pv.file_hash, CSV_MAPPING_VERSION, pv.rejected.length, JSON.stringify(pv.rejected.slice(0, 200)), ctx.userId])).rows[0]!.id;
  let imported = 0, duplicates = 0;
  for (const r of pv.valid) { if (await upsertOffer(q, ctx, provider, r, { origin: 'csv', importId })) imported++; else duplicates++; }
  await q.query(`update pr_imports set imported_count = $2, duplicate_count = $3 where id = $1`, [importId, imported, duplicates]);
  if (imported) await recomputeScores(q, ctx, (await q.query<{ id: string }>(`select id from pr_offers where import_id = $1`, [importId])).rows.map((r) => r.id));
  await audit(q, ctx, 'product_radar.import', `pr_imports/${importId}`);
  return { import_id: importId, imported, duplicates, rejected: pv.rejected.length };
}

/** Removes exactly the rows an import added. */
export async function rollbackImport(q: Queryable, ctx: Ctx, importId: string): Promise<number> {
  const imp = (await q.query<{ state: string }>(`select state from pr_imports where id = $1`, [importId])).rows[0];
  if (!imp) throw new ProblemError('not_found', 'import not found');
  if (imp.state === 'rolled_back') throw new ProblemError('conflict', '已經回滾過了');
  const d = await q.query(`delete from pr_offers where import_id = $1 and origin = 'csv' returning 1`, [importId]);
  await q.query(`update pr_imports set state = 'rolled_back', rolled_back_at = now() where id = $1`, [importId]);
  await audit(q, ctx, 'product_radar.import_rollback', `pr_imports/${importId}`);
  return d.rows.length;
}

export async function listImports(q: Queryable) {
  return (await q.query<{ id: string; provider_code: string; state: string; imported_count: number; rejected_count: number; duplicate_count: number; rejected: Array<{ line: number; reason: string }>; created_at: string }>(
    `select id, provider_code, state, imported_count, rejected_count, duplicate_count, rejected, created_at from pr_imports order by created_at desc limit 20`)).rows
    .map((r) => ({ ...r, created_at: iso(r.created_at)! }));
}

// ── CSV export (PR-010: formula cells are neutralised; unknown stays an empty cell, never 0) ──
export const EXPORT_MAX_ROWS = 1000;
/** The workspace's own offers as CSV. The first columns match the import mapping, so a file can be re-imported. */
export async function exportOffersCsv(q: Queryable, ctx: Ctx, f: Pick<OfferFilter, 'keywords' | 'provider'> = {}): Promise<{ csv: string; rows: number }> {
  const all: OfferRow[] = [];
  let cursor: string | null = null;
  do {
    const page = await listOffers(q, { ...f, cursor, limit: 100 });
    all.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor && all.length < EXPORT_MAX_ROWS);
  const rows = all.slice(0, EXPORT_MAX_ROWS).map((o) => [
    o.provider_item_id, o.title, o.brand ?? '', o.model ?? '', o.market,
    o.price_minor === null ? '' : minorToDecimal(o.price_minor, o.currency!), o.currency ?? '', o.price_observed_at ?? '', o.stock_status,
    o.commission_rate === null ? '' : String(o.commission_rate), o.source_url ?? '',
    o.provider_code, o.synthetic ? 'synthetic' : o.rights, o.commission_verified ? 'verified' : 'unverified', o.fetched_at,
  ]);
  await audit(q, ctx, 'product_radar.export', `pr_offers:${rows.length}`);
  return { csv: toCsv([...CSV_HEADERS, 'provider', 'rights', 'commission_status', 'fetched_at'], rows), rows: rows.length };
}
