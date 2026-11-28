/**
 * Research workflow (SPEC §03/§04, QA-15): competitor notes, opportunity board, pre-registered experiments.
 * "無來源或無授權數據不得觸發自動發布或商業決策": an opportunity can only be approved on verified evidence
 * from a source licensed for internal research, and approval is bound to the content hash.
 */
import { createHash } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Queryable, TenantContext } from '@sr/db';

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;
const need = (ctx: Ctx, p: string) => { if (!ctx.permissions.has(p)) throw new ProblemError('forbidden', `missing permission ${p}`); };
const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);
const outbox = (q: Queryable, ctx: Ctx, type: string, aggregate: string, payload: Record<string, unknown>) =>
  q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values (gen_random_uuid(), $1, $2, $3, 1, $4)`,
    [ctx.tenantId, aggregate, type, JSON.stringify(payload)]);
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const bad = (errors: Array<{ path: string; message: string }>, msg: string) => { if (errors.length) throw new ProblemError('bad_request', msg, errors); };
const HTTPS = /^https:\/\/\S+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// ── competitors ───────────────────────────────────────────────────────────
export interface Competitor {
  id: string; name: string; url: string | null; segment: string; learning: string; features: string; pricing: string; audience: string;
  traffic_flow: string; strengths: string; weaknesses: string; policy_notes: string; differentiation: string;
  claim_status: 'hypothesis' | 'tested'; tested_at: string | null; observed_on: string | null; evidence_url: string | null; updated_at: string;
}
export const COMPETITOR_FIELDS = {
  features: '公開功能', pricing: '價格／收費', audience: '目標人群', traffic_flow: '導流流程',
  strengths: '優點', weaknesses: '缺點', policy_notes: '政策與條款', differentiation: '我們的差異化（假設）',
} as const;

export async function listCompetitors(q: Queryable): Promise<Competitor[]> {
  return (await q.query<Competitor>(`select *, observed_on::text from competitors where tenant_id = app_tenant_id() order by segment, name`)).rows;
}

/** Updates public-research notes (radar:edit). Notes must carry the date they were observed. */
export async function updateCompetitor(q: Queryable, ctx: Ctx, id: string, input: Partial<Record<keyof typeof COMPETITOR_FIELDS, string>> & { observed_on: string; evidence_url?: string | null }) {
  need(ctx, 'radar:edit');
  const errors: Array<{ path: string; message: string }> = [];
  if (!DATE.test(input.observed_on)) errors.push({ path: 'observed_on', message: '請填觀察日期' });
  if (input.evidence_url && !HTTPS.test(input.evidence_url)) errors.push({ path: 'evidence_url', message: '必須是 https 網址' });
  bad(errors, '競品資料不完整');
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const k of Object.keys(COMPETITOR_FIELDS) as Array<keyof typeof COMPETITOR_FIELDS>) {
    if (input[k] !== undefined) { vals.push(input[k]!.trim().slice(0, 1000)); sets.push(`${k} = $${vals.length}`); }
  }
  vals.push(input.observed_on); sets.push(`observed_on = $${vals.length}`);
  if (input.evidence_url !== undefined) { vals.push(input.evidence_url || null); sets.push(`evidence_url = $${vals.length}`); }
  const r = await q.query(`update competitors set ${sets.join(', ')}, updated_at = now() where id = $1 and tenant_id = app_tenant_id() returning id`, vals);
  if (!r.rows.length) throw new ProblemError('not_found', 'competitor not found');
}

/** A differentiation claim becomes "tested" only with evidence (radar:manage); otherwise it stays a hypothesis. */
export async function markCompetitorTested(q: Queryable, ctx: Ctx, id: string, evidenceUrl: string) {
  need(ctx, 'radar:manage');
  if (!HTTPS.test(evidenceUrl)) throw new ProblemError('bad_request', '實測需要證據網址（https）');
  const r = await q.query(`update competitors set claim_status = 'tested', tested_at = now(), evidence_url = $2, updated_at = now()
                            where id = $1 and tenant_id = app_tenant_id() returning id`, [id, evidenceUrl]);
  if (!r.rows.length) throw new ProblemError('not_found', 'competitor not found');
  await audit(q, ctx, 'radar.competitor.tested', `competitors/${id}`);
}

// ── opportunities ─────────────────────────────────────────────────────────
export const SCORE_VERSION = 'opp-score-v1';
/** Transparent priority: demand and fit count double; effort and risk subtract. Range −2 … 18. */
export function opportunityScore(s: { demand: number; fit: number; effort: number; risk: number }): number {
  return s.demand * 2 + s.fit * 2 - s.effort - s.risk;
}

export interface OpportunityInput {
  title: string; hypothesis: string; market_id: string; category_slug?: string | null; evidence_refs: string[];
  demand: number; fit: number; effort: number; risk: number; cost_note?: string; affiliate_status?: 'unknown' | 'pending' | 'approved' | 'not_needed';
}
export interface Opportunity extends Required<Omit<OpportunityInput, 'category_slug'>> {
  id: string; category_slug: string | null; score: number; score_version: string; state: 'draft' | 'review' | 'approved' | 'rejected' | 'archived';
  version: number; content_hash: string; approved_hash: string | null; reviewed_at: string | null; review_note: string | null; updated_at: string;
  evidence: Array<{ id: string; metric: string; status: string; usable: boolean }>;
}
const OPP_STATE: Record<string, string> = { draft: '草稿', review: '待審', approved: '已核准', rejected: '未通過', archived: '封存' };
export { OPP_STATE };

function checkOpp(i: OpportunityInput) {
  const errors: Array<{ path: string; message: string }> = [];
  if (i.title.trim().length < 4 || i.title.trim().length > 80) errors.push({ path: 'title', message: '標題 4–80 字' });
  if (i.hypothesis.trim().length < 10) errors.push({ path: 'hypothesis', message: '需求假設至少 10 字' });
  for (const k of ['demand', 'fit', 'effort', 'risk'] as const) if (!Number.isInteger(i[k]) || i[k] < 1 || i[k] > 5) errors.push({ path: k, message: '1–5 分' });
  if (i.evidence_refs.some((e) => !/^[0-9a-f-]{36}$/.test(e))) errors.push({ path: 'evidence_refs', message: '證據編號格式錯誤' });
  bad(errors, '商機資料不完整');
}
const oppHash = (i: OpportunityInput) => sha([i.title.trim(), i.hypothesis.trim(), i.market_id, i.category_slug ?? null, [...i.evidence_refs].sort(),
  i.demand, i.fit, i.effort, i.risk, (i.cost_note ?? '').trim(), i.affiliate_status ?? 'unknown']);

export async function createOpportunity(q: Queryable, ctx: Ctx, i: OpportunityInput): Promise<{ id: string }> {
  need(ctx, 'radar:edit');
  checkOpp(i);
  const r = await q.query<{ id: string }>(
    `insert into research_opportunities (tenant_id, title, hypothesis, market_id, category_slug, evidence_refs, demand, fit, effort, risk, score, score_version,
       cost_note, affiliate_status, content_hash, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`,
    [ctx.tenantId, i.title.trim(), i.hypothesis.trim(), i.market_id, i.category_slug || null, [...new Set(i.evidence_refs)], i.demand, i.fit, i.effort, i.risk,
      opportunityScore(i), SCORE_VERSION, (i.cost_note ?? '').trim(), i.affiliate_status ?? 'unknown', oppHash(i), ctx.userId]);
  return { id: r.rows[0]!.id };
}

/** Any edit creates a new version and drops a previous approval (back to draft). */
export async function updateOpportunity(q: Queryable, ctx: Ctx, id: string, baseVersion: number, i: OpportunityInput): Promise<void> {
  need(ctx, 'radar:edit');
  checkOpp(i);
  const r = await q.query(
    `update research_opportunities set title = $3, hypothesis = $4, market_id = $5, category_slug = $6, evidence_refs = $7, demand = $8, fit = $9, effort = $10, risk = $11,
            score = $12, score_version = $13, cost_note = $14, affiliate_status = $15, content_hash = $16, version = version + 1, state = 'draft',
            approved_hash = null, reviewer_id = null, reviewed_at = null, updated_at = now()
      where id = $1 and tenant_id = app_tenant_id() and version = $2 and state <> 'archived' returning id`,
    [id, baseVersion, i.title.trim(), i.hypothesis.trim(), i.market_id, i.category_slug || null, [...new Set(i.evidence_refs)], i.demand, i.fit, i.effort, i.risk,
      opportunityScore(i), SCORE_VERSION, (i.cost_note ?? '').trim(), i.affiliate_status ?? 'unknown', oppHash(i)]);
  if (!r.rows.length) throw new ProblemError('conflict', '這個商機已被修改或封存，請重新整理');
}

export async function listOpportunities(q: Queryable): Promise<Opportunity[]> {
  const rows = (await q.query<Omit<Opportunity, 'evidence'>>(
    `select id, title, hypothesis, market_id, category_slug, evidence_refs::text[] as evidence_refs, demand, fit, effort, risk, score, score_version, cost_note,
            affiliate_status, state, version, content_hash, approved_hash, reviewed_at, review_note, updated_at
       from research_opportunities where tenant_id = app_tenant_id() and state <> 'archived'
      order by case state when 'review' then 0 when 'draft' then 1 when 'approved' then 2 else 3 end, score desc, updated_at desc`)).rows;
  const ids = [...new Set(rows.flatMap((r) => r.evidence_refs))];
  const ev = ids.length ? (await q.query<{ id: string; metric: string; status: string; usable: boolean }>(
    `select o.id, o.metric, o.status, (o.status = 'verified' and s.license_status = 'approved' and s.allow_internal) as usable
       from market_observations o join research_sources s on s.id = o.source_id where o.id = any($1::uuid[]) and o.tenant_id = app_tenant_id()`, [ids])).rows : [];
  const by = new Map(ev.map((e) => [e.id, e]));
  return rows.map((r) => ({ ...r, evidence: r.evidence_refs.map((id) => by.get(id) ?? { id, metric: '（找不到這筆證據）', status: 'missing', usable: false }) }));
}

export async function submitOpportunity(q: Queryable, ctx: Ctx, id: string, version: number) {
  need(ctx, 'radar:edit');
  const r = await q.query(`update research_opportunities set state = 'review', updated_at = now() where id = $1 and tenant_id = app_tenant_id() and version = $2 and state = 'draft' returning id`, [id, version]);
  if (!r.rows.length) throw new ProblemError('conflict', '只有最新版本的草稿可以送審');
}

/**
 * Approve (radar:manage) a specific version. Fails closed unless every cited observation is verified
 * and comes from a source approved for internal research. Emits market.opportunity_approved.v1 (ids only).
 */
export async function approveOpportunity(q: Queryable, ctx: Ctx, id: string, version: number, note?: string) {
  need(ctx, 'radar:manage');
  const o = (await q.query<{ state: string; version: number; content_hash: string; evidence_refs: string[] }>(
    `select state, version, content_hash, evidence_refs::text[] as evidence_refs from research_opportunities where id = $1 and tenant_id = app_tenant_id() for update`, [id])).rows[0];
  if (!o) throw new ProblemError('not_found', 'opportunity not found');
  if (o.version !== version) throw new ProblemError('conflict', '版本已變更，請重新審閱');
  if (o.state !== 'review') throw new ProblemError('conflict', '只有待審的商機可以核准');
  if (!o.evidence_refs.length) throw new ProblemError('rule_violation', '沒有引用任何證據，不能核准');
  const usable = (await q.query<{ n: number }>(
    `select count(*)::int as n from market_observations o join research_sources s on s.id = o.source_id
      where o.id = any($1::uuid[]) and o.tenant_id = app_tenant_id() and o.status = 'verified' and s.license_status = 'approved' and s.allow_internal`,
    [o.evidence_refs])).rows[0]!.n;
  if (usable !== o.evidence_refs.length) throw new ProblemError('rule_violation', '引用的證據有未驗證或來源未授權的資料，不能核准');
  await q.query(`update research_opportunities set state = 'approved', approved_hash = content_hash, reviewer_id = $2, reviewed_at = now(), review_note = $3, updated_at = now()
                  where id = $1`, [id, ctx.userId, note?.trim() || null]);
  await audit(q, ctx, 'radar.opportunity.approve', `research_opportunities/${id}`);
  await outbox(q, ctx, 'market.opportunity_approved.v1', id, { opportunity_id: id, version });
}

export async function rejectOpportunity(q: Queryable, ctx: Ctx, id: string, note: string) {
  need(ctx, 'radar:manage');
  if (note.trim().length < 4) throw new ProblemError('bad_request', '請說明未通過的原因');
  const r = await q.query(`update research_opportunities set state = 'rejected', reviewer_id = $2, reviewed_at = now(), review_note = $3, updated_at = now()
                            where id = $1 and tenant_id = app_tenant_id() and state = 'review' returning id`, [id, ctx.userId, note.trim()]);
  if (!r.rows.length) throw new ProblemError('conflict', '只有待審的商機可以退回');
  await audit(q, ctx, 'radar.opportunity.reject', `research_opportunities/${id}`);
}

// ── experiments ───────────────────────────────────────────────────────────
export interface ExperimentPlan {
  key: string; hypothesis: string; audience: string; market_id: string; variants: string[]; primary_metric: string; min_sample_per_variant: number;
  starts_on: string; ends_on: string; stop_rule: string; budget_minor: bigint | string; currency: string; opportunity_id?: string | null;
}
export interface Experiment {
  id: string; key: string; opportunity_id: string | null; hypothesis: string; audience: string; market_id: string; variants: string[]; primary_metric: string;
  min_sample_per_variant: number; starts_on: string; ends_on: string; stop_rule: string; budget_minor: string; currency: string; plan_hash: string | null;
  state: 'draft' | 'registered' | 'running' | 'stopped' | 'completed'; registered_at: string | null; conclusion: Conclusion | null; conclusion_note: string | null;
  closed_at: string | null; results: Result[];
}
export type Conclusion = 'positive' | 'negative' | 'no_difference' | 'inconclusive';
export const CONCLUSION_LABEL: Record<Conclusion, string> = { positive: '假設成立', negative: '結果相反', no_difference: '沒有差異', inconclusive: '無法判定' };
export const EXP_STATE: Record<Experiment['state'], string> = { draft: '草稿', registered: '已登記', running: '進行中', stopped: '已停止', completed: '已完成' };
export interface Result { variant: string; sample_n: number; value: string; ci_low: string; ci_high: string; computed_at: string }

/** QA-15: no minors or sensitive categories in early research audiences. */
const SENSITIVE = /未成年|兒童|孩童|小學|國中|高中生|健康狀況|病史|疾病|宗教|政治|性傾向|種族|族裔|身心障礙|懷孕|minor|child|health|religio|politic|ethnic|sexual/i;

function checkPlan(p: ExperimentPlan) {
  const errors: Array<{ path: string; message: string }> = [];
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(p.key)) errors.push({ path: 'key', message: '代稱只能用小寫英數與 -' });
  if (p.hypothesis.trim().length < 10) errors.push({ path: 'hypothesis', message: '假設至少 10 字，要寫出預期方向' });
  if (p.audience.trim().length < 4) errors.push({ path: 'audience', message: '請描述受眾' });
  if (SENSITIVE.test(p.audience)) errors.push({ path: 'audience', message: '初期研究不納入未成年或敏感資料族群' });
  const vs = p.variants.map((v) => v.trim()).filter(Boolean);
  if (vs.length < 2 || new Set(vs).size !== vs.length) errors.push({ path: 'variants', message: '至少 2 個不重複的組別（含對照組）' });
  if (p.primary_metric.trim().length < 2) errors.push({ path: 'primary_metric', message: '只能有一個主要指標，必填' });
  if (!Number.isInteger(p.min_sample_per_variant) || p.min_sample_per_variant < 30) errors.push({ path: 'min_sample_per_variant', message: '每組最低樣本至少 30' });
  if (!DATE.test(p.starts_on) || !DATE.test(p.ends_on) || p.ends_on <= p.starts_on) errors.push({ path: 'period', message: '期間不正確' });
  if (p.stop_rule.trim().length < 10) errors.push({ path: 'stop_rule', message: '停止規則至少 10 字（何時必須提前停止）' });
  if (!/^\d{1,15}$/.test(String(p.budget_minor))) errors.push({ path: 'budget', message: '預算需為非負整數（最小單位）' });
  bad(errors, '實驗計畫不完整');
}
export const planHash = (p: ExperimentPlan) => sha([p.hypothesis.trim(), p.audience.trim(), p.market_id, p.variants.map((v) => v.trim()), p.primary_metric.trim(),
  p.min_sample_per_variant, p.starts_on, p.ends_on, p.stop_rule.trim(), String(p.budget_minor), p.currency]);

export async function createExperiment(q: Queryable, ctx: Ctx, p: ExperimentPlan): Promise<{ id: string }> {
  need(ctx, 'radar:edit');
  checkPlan(p);
  const dup = await q.query(`select 1 from experiments where tenant_id = app_tenant_id() and key = $1`, [p.key]);
  if (dup.rows.length) throw new ProblemError('conflict', '代稱已被使用');
  const r = await q.query<{ id: string }>(
    `insert into experiments (tenant_id, key, opportunity_id, hypothesis, audience, market_id, variants, primary_metric, min_sample_per_variant, starts_on, ends_on, stop_rule, budget_minor, currency)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [ctx.tenantId, p.key, p.opportunity_id || null, p.hypothesis.trim(), p.audience.trim(), p.market_id, p.variants.map((v) => v.trim()).filter(Boolean),
      p.primary_metric.trim(), p.min_sample_per_variant, p.starts_on, p.ends_on, p.stop_rule.trim(), String(p.budget_minor), p.currency]);
  return { id: r.rows[0]!.id };
}

/** Pre-registration (radar:manage): freezes the plan (DB trigger) and records its hash. */
export async function registerExperiment(q: Queryable, ctx: Ctx, id: string, today: string) {
  need(ctx, 'radar:manage');
  const e = (await q.query<ExperimentPlan & { state: string; budget_minor: string }>(
    `select key, hypothesis, audience, market_id, variants, primary_metric, min_sample_per_variant, starts_on::text, ends_on::text, stop_rule, budget_minor::text, currency, state
       from experiments where id = $1 and tenant_id = app_tenant_id()`, [id])).rows[0];
  if (!e) throw new ProblemError('not_found', 'experiment not found');
  if (e.state !== 'draft') throw new ProblemError('conflict', '已經登記過了');
  if (e.starts_on < today) throw new ProblemError('rule_violation', '開始日已過，事前登記必須在實驗開始前完成');
  checkPlan(e);
  await q.query(`update experiments set state = 'registered', plan_hash = $2, registered_by = $3, registered_at = now() where id = $1`, [id, planHash(e), ctx.userId]);
  await audit(q, ctx, 'radar.experiment.register', `experiments/${id}`);
}

/** Results are appended (never edited) and must include an uncertainty interval. */
export async function recordResult(q: Queryable, ctx: Ctx, id: string, r: { variant: string; sample_n: number; value: string; ci_low: string; ci_high: string }) {
  need(ctx, 'radar:edit');
  const e = (await q.query<{ state: string; variants: string[] }>(`select state, variants from experiments where id = $1 and tenant_id = app_tenant_id()`, [id])).rows[0];
  if (!e) throw new ProblemError('not_found', 'experiment not found');
  if (e.state !== 'registered' && e.state !== 'running') throw new ProblemError('conflict', '只有已登記或進行中的實驗可以記錄結果');
  if (!e.variants.includes(r.variant)) throw new ProblemError('bad_request', '沒有這個組別');
  const num = /^-?\d{1,12}(\.\d{1,8})?$/;
  if (![r.value, r.ci_low, r.ci_high].every((x) => num.test(x)) || !Number.isInteger(r.sample_n) || r.sample_n < 0) throw new ProblemError('bad_request', '數值格式不正確');
  if (!(Number(r.ci_low) <= Number(r.value) && Number(r.value) <= Number(r.ci_high))) throw new ProblemError('bad_request', '信賴區間必須包含數值');
  if (e.state === 'registered') await q.query(`update experiments set state = 'running' where id = $1`, [id]);
  await q.query(`insert into experiment_results (tenant_id, experiment_id, variant, sample_n, value, ci_low, ci_high) values ($1,$2,$3,$4,$5,$6,$7)`,
    [ctx.tenantId, id, r.variant, r.sample_n, r.value, r.ci_low, r.ci_high]);
}

/**
 * Close an experiment (radar:manage).
 * - "complete" with a directional conclusion (positive / negative / no_difference) is only allowed after
 *   the planned end date AND once every variant reached the minimum sample — no early winners.
 * - "stop" (stop rule triggered) is always allowed, but the conclusion is forced to "inconclusive"
 *   unless the sample was reached. Negative results are kept like any other.
 */
export async function closeExperiment(q: Queryable, ctx: Ctx, id: string, d: { action: 'complete' | 'stop'; conclusion: Conclusion; note: string; today: string }) {
  need(ctx, 'radar:manage');
  if (d.note.trim().length < 10) throw new ProblemError('bad_request', '請寫結論說明（至少 10 字），包含不確定性');
  const e = (await q.query<{ state: string; ends_on: string; min_sample_per_variant: number; variants: string[] }>(
    `select state, ends_on::text, min_sample_per_variant, variants from experiments where id = $1 and tenant_id = app_tenant_id() for update`, [id])).rows[0];
  if (!e) throw new ProblemError('not_found', 'experiment not found');
  if (e.state !== 'registered' && e.state !== 'running') throw new ProblemError('conflict', '實驗不在進行中');
  const latest = (await q.query<{ variant: string; sample_n: number }>(
    `select distinct on (variant) variant, sample_n from experiment_results where experiment_id = $1 order by variant, computed_at desc, id`, [id])).rows;
  const samples = new Map(latest.map((r) => [r.variant, r.sample_n]));
  const sampleMet = e.variants.every((v) => (samples.get(v) ?? 0) >= e.min_sample_per_variant);
  let conclusion = d.conclusion;
  if (d.action === 'complete') {
    if (d.today <= e.ends_on) throw new ProblemError('rule_violation', '還沒到登記的結束日，不能提前宣布結果');
    if (!sampleMet && conclusion !== 'inconclusive') throw new ProblemError('rule_violation', '有組別未達最低樣本，只能判定為「無法判定」');
  } else if (!sampleMet) {
    conclusion = 'inconclusive';
  }
  await q.query(`update experiments set state = $2, conclusion = $3, conclusion_note = $4, closed_at = now() where id = $1`,
    [id, d.action === 'complete' ? 'completed' : 'stopped', conclusion, d.note.trim().slice(0, 1000)]);
  await audit(q, ctx, `radar.experiment.${d.action}`, `experiments/${id}`);
  await outbox(q, ctx, 'experiment.completed.v1', id, { experiment_id: id, conclusion, stopped_early: d.action === 'stop' });
}

export async function listExperiments(q: Queryable): Promise<Experiment[]> {
  const rows = (await q.query<Omit<Experiment, 'results'>>(
    `select id, key, opportunity_id, hypothesis, audience, market_id, variants, primary_metric, min_sample_per_variant, starts_on::text, ends_on::text, stop_rule,
            budget_minor::text, currency, plan_hash, state, registered_at, conclusion, conclusion_note, closed_at
       from experiments where tenant_id = app_tenant_id() order by case state when 'running' then 0 when 'registered' then 1 when 'draft' then 2 else 3 end, starts_on desc`)).rows;
  if (!rows.length) return [];
  const res = (await q.query<Result & { experiment_id: string }>(
    `select distinct on (experiment_id, variant) experiment_id, variant, sample_n, value::text, ci_low::text, ci_high::text, computed_at
       from experiment_results where experiment_id = any($1::uuid[]) order by experiment_id, variant, computed_at desc, id`, [rows.map((r) => r.id)])).rows;
  return rows.map((r) => ({ ...r, results: res.filter((x) => x.experiment_id === r.id).map(({ experiment_id: _, ...x }) => x) }));
}
