/**
 * Market Radar (SPEC §04, SR-009, QA-15): source + licence matrix, evidence observations, shopping calendar.
 * Rules:
 * - a source is unusable until its licence is approved; each use (internal, public, derived; prices,
 *   reviews, rankings) is a separate flag
 * - an observation needs a URL (for external sources), period, unit and method; an unknown sample stays null
 * - only verified observations from sources approved for public display are public
 * - calendar dates are candidates until a reviewer confirms them with an official announcement URL;
 *   confirming never publishes anything by itself
 */
import { ProblemError } from '@sr/contracts';
import type { Queryable, TenantContext } from '@sr/db';

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;
const need = (ctx: Ctx, p: string) => { if (!ctx.permissions.has(p)) throw new ProblemError('forbidden', `missing permission ${p}`); };
const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);
const HTTPS = /^https:\/\/[^\s]+$/;

export const LICENSE_STATUS = { unknown: '未確認', pending: '審核中', approved: '已核准', restricted: '受限', denied: '不可使用' } as const;
export type LicenseStatus = keyof typeof LICENSE_STATUS;
export const SOURCE_KIND: Record<string, string> = {
  search_trends: '搜尋趨勢', bestseller: '商品榜', affiliate_report: '聯盟報表', official_stats: '官方統計',
  industry_report: '產業報告', survey: '調查', first_party: '本站資料', platform_trends: '平台趨勢',
};
export const EVENT_KIND: Record<string, string> = { shopping_festival: '購物節', holiday: '節日', platform_sale: '平台活動', season: '季節' };

// ── sources ───────────────────────────────────────────────────────────────
export interface Source {
  id: string; key: string; name: string; kind: string; url: string | null; markets: string[]; access_method: string;
  license_status: LicenseStatus; allow_internal: boolean; allow_public_display: boolean; allow_derived: boolean;
  show_prices: boolean; show_reviews: boolean; show_rankings: boolean; legal_owner: string | null; terms_url: string | null;
  reviewed_at: string | null; next_review_at: string | null; notes: string; observation_count: number; review_due: boolean;
}

export async function listSources(q: Queryable, today = new Date()): Promise<Source[]> {
  return (await q.query<Source>(
    `select s.id, s.key, s.name, s.kind, s.url, s.markets, s.access_method, s.license_status, s.allow_internal, s.allow_public_display, s.allow_derived,
            s.show_prices, s.show_reviews, s.show_rankings, s.legal_owner, s.terms_url, s.reviewed_at, s.next_review_at::text, s.notes,
            (select count(*)::int from market_observations o where o.source_id = s.id) as observation_count,
            (s.next_review_at is not null and s.next_review_at <= $1::date) as review_due
       from research_sources s where s.tenant_id = app_tenant_id()
      order by case s.license_status when 'approved' then 0 when 'pending' then 1 when 'unknown' then 2 when 'restricted' then 3 else 4 end, s.name`,
    [today.toISOString().slice(0, 10)])).rows;
}

export interface LicenseDecision {
  license_status: LicenseStatus;
  allow_internal?: boolean; allow_public_display?: boolean; allow_derived?: boolean;
  show_prices?: boolean; show_reviews?: boolean; show_rankings?: boolean;
  terms_url?: string | null; next_review_at: string; notes?: string;
}

/**
 * Licence review (radar:manage). Any status other than "approved" clears every use flag (fail closed);
 * already-verified observations from a source that loses approval drop out of public results immediately.
 */
export async function reviewSourceLicense(q: Queryable, ctx: Ctx, sourceId: string, d: LicenseDecision): Promise<void> {
  need(ctx, 'radar:manage');
  if (!(d.license_status in LICENSE_STATUS)) throw new ProblemError('bad_request', 'unknown licence status');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.next_review_at)) throw new ProblemError('bad_request', '請填下次複核日期', [{ path: 'next_review_at', message: '日期格式 YYYY-MM-DD' }]);
  if (d.terms_url && !HTTPS.test(d.terms_url)) throw new ProblemError('bad_request', '條款網址必須是 https', [{ path: 'terms_url', message: '必須是 https 網址' }]);
  const ok = d.license_status === 'approved';
  if (ok && !d.terms_url) {
    const cur = await q.query<{ kind: string }>(`select kind from research_sources where id = $1 and tenant_id = app_tenant_id()`, [sourceId]);
    if (cur.rows[0] && cur.rows[0].kind !== 'first_party' && cur.rows[0].kind !== 'affiliate_report') {
      throw new ProblemError('rule_violation', '外部來源核准時必須附上授權條款網址', [{ path: 'terms_url', message: '必填' }]);
    }
  }
  const f = (b?: boolean) => ok && !!b;
  const r = await q.query(
    `update research_sources set license_status = $2, allow_internal = $3, allow_public_display = $4, allow_derived = $5,
            show_prices = $6, show_reviews = $7, show_rankings = $8, terms_url = coalesce($9, terms_url), next_review_at = $10,
            notes = coalesce($11, notes), reviewed_by = $12, reviewed_at = now()
      where id = $1 and tenant_id = app_tenant_id() returning id`,
    [sourceId, d.license_status, f(d.allow_internal), f(d.allow_public_display), f(d.allow_derived), f(d.show_prices), f(d.show_reviews), f(d.show_rankings),
      d.terms_url || null, d.next_review_at, d.notes?.trim() || null, ctx.userId]);
  if (!r.rows.length) throw new ProblemError('not_found', 'source not found');
  await audit(q, ctx, `radar.source_license.${d.license_status}`, `research_sources/${sourceId}`);
}

// ── observations ──────────────────────────────────────────────────────────
export interface ObservationInput {
  source_id: string; market_id: string; category_slug?: string | null; metric: string; value: string; unit: string;
  sample_size?: number | null; denominator?: string | null; period_start: string; period_end: string; region?: string; method: string; evidence_url?: string | null;
}
export interface Observation extends Required<Omit<ObservationInput, 'category_slug'>> {
  id: string; category_slug: string | null; status: 'draft' | 'verified' | 'rejected'; source_name: string; source_kind: string;
  license_status: LicenseStatus; allow_internal: boolean; verified_at: string | null; review_note: string | null; created_at: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Records evidence as a draft (radar:edit). Numbers are kept as exact decimals; unknown sample stays null. */
export async function recordObservation(q: Queryable, ctx: Ctx, input: ObservationInput): Promise<{ id: string }> {
  need(ctx, 'radar:edit');
  const errors: Array<{ path: string; message: string }> = [];
  const metric = input.metric.trim();
  const unit = input.unit.trim();
  const method = input.method.trim();
  if (metric.length < 2 || metric.length > 80) errors.push({ path: 'metric', message: '指標名稱 2–80 字' });
  if (!/^-?\d{1,12}(\.\d{1,6})?$/.test(input.value.trim())) errors.push({ path: 'value', message: '數值格式不正確（最多 6 位小數）' });
  if (!unit) errors.push({ path: 'unit', message: '必須有單位' });
  if (method.length < 4) errors.push({ path: 'method', message: '請說明統計口徑（至少 4 字）' });
  if (!DATE.test(input.period_start) || !DATE.test(input.period_end)) errors.push({ path: 'period', message: '觀測期間格式 YYYY-MM-DD' });
  else if (input.period_end < input.period_start) errors.push({ path: 'period', message: '結束日不可早於開始日' });
  if (input.sample_size != null && (!Number.isInteger(input.sample_size) || input.sample_size <= 0)) errors.push({ path: 'sample_size', message: '樣本數必須是正整數；未知請留空' });
  if (input.evidence_url && !HTTPS.test(input.evidence_url)) errors.push({ path: 'evidence_url', message: '證據網址必須是 https' });
  const src = (await q.query<{ kind: string }>(`select kind from research_sources where id = $1 and tenant_id = app_tenant_id()`, [input.source_id])).rows[0];
  if (!src) errors.push({ path: 'source_id', message: '找不到來源' });
  else if (src.kind !== 'first_party' && src.kind !== 'affiliate_report' && !input.evidence_url) errors.push({ path: 'evidence_url', message: '外部來源必須附證據網址' });
  if (errors.length) throw new ProblemError('bad_request', '觀測資料不完整', errors);
  const r = await q.query<{ id: string }>(
    `insert into market_observations (tenant_id, source_id, market_id, category_slug, metric, value, unit, sample_size, denominator, period_start, period_end, region, method, evidence_url, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
    [ctx.tenantId, input.source_id, input.market_id, input.category_slug || null, metric, input.value.trim(), unit, input.sample_size ?? null,
      input.denominator?.trim() || null, input.period_start, input.period_end, input.region?.trim() ?? '', method, input.evidence_url || null, ctx.userId]);
  return { id: r.rows[0]!.id };
}

export async function listObservations(q: Queryable, opts: { status?: 'draft' | 'verified' | 'rejected'; market?: string } = {}): Promise<Observation[]> {
  return (await q.query<Observation>(
    `select o.id, o.source_id, o.market_id, o.category_slug, o.metric, o.value::text as value, o.unit, o.sample_size, o.denominator,
            o.period_start::text, o.period_end::text, o.region, o.method, o.evidence_url, o.status, o.verified_at, o.review_note, o.created_at,
            s.name as source_name, s.kind as source_kind, s.license_status, s.allow_internal
       from market_observations o join research_sources s on s.id = o.source_id
      where o.tenant_id = app_tenant_id() and ($1::text is null or o.status = $1) and ($2::text is null or o.market_id = $2)
      order by o.period_end desc, o.created_at desc limit 200`, [opts.status ?? null, opts.market ?? null])).rows;
}

/**
 * Verify or reject (radar:manage). Verification fails closed unless the source licence is approved for
 * internal research; rejection always works and keeps a note.
 */
export async function reviewObservation(q: Queryable, ctx: Ctx, id: string, decision: 'verify' | 'reject', note?: string): Promise<void> {
  need(ctx, 'radar:manage');
  const o = (await q.query<{ status: string; license_status: string; allow_internal: boolean }>(
    `select o.status, s.license_status, s.allow_internal from market_observations o join research_sources s on s.id = o.source_id
      where o.id = $1 and o.tenant_id = app_tenant_id()`, [id])).rows[0];
  if (!o) throw new ProblemError('not_found', 'observation not found');
  if (decision === 'verify' && !(o.license_status === 'approved' && o.allow_internal)) {
    throw new ProblemError('rule_violation', '來源授權尚未核准內部研究使用，不能驗證這筆資料');
  }
  await q.query(
    `update market_observations set status = $2, verified_by = $3, verified_at = case when $2 = 'verified' then now() else null end, review_note = $4
      where id = $1 and tenant_id = app_tenant_id()`, [id, decision === 'verify' ? 'verified' : 'rejected', ctx.userId, note?.trim() || null]);
  await audit(q, ctx, `radar.observation.${decision}`, `market_observations/${id}`);
}

export interface PublicObservation {
  id: string; metric: string; value: string; unit: string; sample_size: number | null; denominator: string | null; period_start: string; period_end: string;
  region: string; method: string; evidence_url: string | null; category_slug: string | null; source_name: string; source_url: string | null; verified_at: string;
}
export async function publicObservations(q: Queryable, market: string, category?: string): Promise<PublicObservation[]> {
  return (await q.query<PublicObservation>(
    `select id, metric, value::text as value, unit, sample_size, denominator, period_start::text, period_end::text, region, method, evidence_url,
            category_slug, source_name, source_url, verified_at from public_market_observations($1, $2)`, [market, category ?? null])).rows;
}

// ── calendar ──────────────────────────────────────────────────────────────
export interface CalendarEvent {
  id: string; market_id: string; slug: string; name: string; kind: string; starts_on: string; ends_on: string; timezone: string;
  date_status: 'candidate' | 'confirmed' | 'cancelled'; source_url: string | null; confirmed_at: string | null; themes: string[]; notes: string;
}
const EVENT_COLS = `id, market_id, slug, name, kind, starts_on::text, ends_on::text, timezone, date_status, source_url, confirmed_at, themes, notes`;

/** "Today" in the market's own timezone, so an event doesn't disappear early or late for that market. */
export function localDate(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Public: upcoming (or ongoing) events for a market from the official tenant. */
export async function upcomingEvents(q: Queryable, market: string, opts: { limit?: number; now?: Date; timezone?: string } = {}): Promise<CalendarEvent[]> {
  const tz = opts.timezone ?? (await q.query<{ timezone: string }>(`select timezone from markets where id = $1`, [market])).rows[0]?.timezone ?? 'UTC';
  return (await q.query<CalendarEvent>(
    `select ${EVENT_COLS} from calendar_events where market_id = $1 and ends_on >= $2::date and date_status <> 'cancelled'
      order by starts_on, name limit $3`, [market, localDate(tz, opts.now), Math.min(opts.limit ?? 50, 200)])).rows;
}

export async function listCalendar(q: Queryable, market: string): Promise<CalendarEvent[]> {
  return (await q.query<CalendarEvent>(`select ${EVENT_COLS} from calendar_events where tenant_id = app_tenant_id() and market_id = $1 order by starts_on`, [market])).rows;
}

export interface EventInput { market_id: string; slug: string; name: string; kind: string; starts_on: string; ends_on: string; timezone: string; themes?: string[]; notes?: string }

/** Adds a candidate date (radar:edit). */
export async function addCalendarEvent(q: Queryable, ctx: Ctx, e: EventInput): Promise<{ id: string }> {
  need(ctx, 'radar:edit');
  const errors: Array<{ path: string; message: string }> = [];
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(e.slug)) errors.push({ path: 'slug', message: '代稱只能用小寫英數與 -' });
  if (e.name.trim().length < 2) errors.push({ path: 'name', message: '名稱至少 2 字' });
  if (!(e.kind in EVENT_KIND)) errors.push({ path: 'kind', message: '類型不正確' });
  if (!DATE.test(e.starts_on) || !DATE.test(e.ends_on) || e.ends_on < e.starts_on) errors.push({ path: 'dates', message: '日期不正確' });
  try { new Intl.DateTimeFormat('en', { timeZone: e.timezone }); } catch { errors.push({ path: 'timezone', message: '不是有效的 IANA 時區' }); }
  if (errors.length) throw new ProblemError('bad_request', '節日資料不完整', errors);
  const dup = await q.query(`select 1 from calendar_events where tenant_id = app_tenant_id() and market_id = $1 and slug = $2 and starts_on = $3`, [e.market_id, e.slug, e.starts_on]);
  if (dup.rows.length) throw new ProblemError('conflict', '同一市場同一天已有這個節日');
  const r = await q.query<{ id: string }>(
    `insert into calendar_events (tenant_id, market_id, slug, name, kind, starts_on, ends_on, timezone, themes, notes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [ctx.tenantId, e.market_id, e.slug, e.name.trim(), e.kind, e.starts_on, e.ends_on, e.timezone, e.themes ?? [], e.notes?.trim() ?? '']);
  await audit(q, ctx, 'radar.calendar.add', `calendar_events/${r.rows[0]!.id}`);
  return { id: r.rows[0]!.id };
}

/**
 * Confirm (with an official announcement URL), move, or cancel a date (radar:manage). Changing the dates
 * of a confirmed event sends it back to "candidate" — the old confirmation no longer covers it.
 * Records `market.calendar_updated.v1` in the outbox for Studio; nothing is published automatically.
 */
export async function reviewCalendarEvent(q: Queryable, ctx: Ctx, id: string,
  d: { action: 'confirm'; source_url: string } | { action: 'cancel'; note?: string } | { action: 'reschedule'; starts_on: string; ends_on: string }): Promise<void> {
  need(ctx, 'radar:manage');
  let r;
  if (d.action === 'confirm') {
    if (!HTTPS.test(d.source_url ?? '')) throw new ProblemError('bad_request', '確認日期需要官方公告網址（https）', [{ path: 'source_url', message: '必填' }]);
    r = await q.query(`update calendar_events set date_status = 'confirmed', source_url = $2, confirmed_by = $3, confirmed_at = now(), updated_at = now()
                        where id = $1 and tenant_id = app_tenant_id() and date_status <> 'cancelled' returning id`, [id, d.source_url, ctx.userId]);
  } else if (d.action === 'cancel') {
    r = await q.query(`update calendar_events set date_status = 'cancelled', notes = coalesce(nullif($2, ''), notes), updated_at = now()
                        where id = $1 and tenant_id = app_tenant_id() returning id`, [id, d.note?.trim() ?? '']);
  } else {
    if (!DATE.test(d.starts_on) || !DATE.test(d.ends_on) || d.ends_on < d.starts_on) throw new ProblemError('bad_request', '日期不正確');
    r = await q.query(`update calendar_events set starts_on = $2, ends_on = $3, date_status = 'candidate', source_url = null, confirmed_by = null, confirmed_at = null, updated_at = now()
                        where id = $1 and tenant_id = app_tenant_id() returning id`, [id, d.starts_on, d.ends_on]);
  }
  if (!r.rows.length) throw new ProblemError('not_found', 'event not found');
  await audit(q, ctx, `radar.calendar.${d.action}`, `calendar_events/${id}`);
  await q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values (gen_random_uuid(), $1, $2, 'market.calendar_updated.v1', 1, $3)`,
    [ctx.tenantId, id, JSON.stringify({ event_id: id, action: d.action, auto_publish: false })]);
}
export * from './research.ts';
export * from './surveys.ts';
