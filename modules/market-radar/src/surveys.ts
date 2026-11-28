/**
 * Consumer surveys and interview guides (SPEC §04, SR-009, QA-15).
 * - versioned templates; need and willingness-to-pay are separate sections and reported separately
 * - adults only (18+ confirmation), explicit consent, no sensitive questions, free text is redacted
 *   (emails, phone numbers, long digit runs) before it is stored
 * - each respondent gets a one-time withdrawal code; withdrawing wipes the answers
 * - reports are aggregate-only and suppress any count below the survey's minimum group size
 */
import { createHash, randomInt } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Queryable, TenantContext } from '@sr/db';

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;
const need = (ctx: Ctx, p: string) => { if (!ctx.permissions.has(p)) throw new ProblemError('forbidden', `missing permission ${p}`); };

export type Section = 'need' | 'willingness' | 'profile';
export const SECTION_LABEL: Record<Section, string> = { need: '需求', willingness: '付費意願', profile: '購物習慣' };
export type Question =
  | { id: string; type: 'single'; section: Section; label: string; options: string[] }
  | { id: string; type: 'multi'; section: Section; label: string; options: string[] }
  | { id: string; type: 'scale'; section: Section; label: string; min: 1; max: 5; low: string; high: string }
  | { id: string; type: 'text'; section: Section; label: string };

export const CONSENT_VERSION = 'research-consent-tw-2026.11-v1';
export const CONSENT_TEXT = '這是匿名研究問卷，不會詢問姓名、聯絡方式或敏感資料；文字作答中的 Email、電話等會自動移除。結果只以統計方式呈現，人數太少的選項不顯示。送出後會給你一組撤回代碼，之後可以隨時撤回作答。僅限年滿 18 歲。';

export const TEMPLATES = {
  'consumer-shopping-v1': {
    kind: 'survey' as const, title: '購物比價習慣調查', intro: '想了解你在網購前怎麼比價、在意哪些資訊。約 2 分鐘，全部匿名。',
    questions: [
      { id: 'q1', type: 'single', section: 'need', label: '你最常在哪裡比價？', options: ['綜合電商站內搜尋', '比價網站', '社群或朋友推薦', '幾乎不比價'] },
      { id: 'q2', type: 'multi', section: 'need', label: '買 3C 前最在意哪些資訊？（可複選）', options: ['規格比較', '含運費的總成本', '真實使用評價', '優惠期限', '相容性'] },
      { id: 'q3', type: 'scale', section: 'need', label: '看到「總成本，並標示未知費用」對你有多大幫助？', min: 1, max: 5, low: '沒幫助', high: '非常有幫助' },
      { id: 'q4', type: 'text', section: 'need', label: '最近一次比價時，最麻煩的是什麼？（請勿填寫個資）' },
      { id: 'q5', type: 'single', section: 'willingness', label: '如果有價格追蹤、清單同步等進階工具，你願意每月付多少？', options: ['不願意付費', 'NT$30 以下', 'NT$30–99', 'NT$100 以上'] },
      { id: 'q6', type: 'scale', section: 'willingness', label: '上一題的意願有多強？', min: 1, max: 5, low: '只是想想', high: '現在就會付' },
      { id: 'q7', type: 'single', section: 'profile', label: '你多常網購？', options: ['每週', '每月數次', '每月一次', '更少'] },
    ] as Question[],
  },
  'creator-interview-v1': {
    kind: 'interview' as const, title: '創作者訪談大綱', intro: '15–30 位創作者，每位約 30 分鐘。只記錄重點，不錄音、不記姓名，以 P01、P02 編號。',
    questions: [
      { id: 'i1', type: 'text', section: 'need', label: '你現在怎麼管理推薦連結與選物頁？最花時間的是哪一步？' },
      { id: 'i2', type: 'text', section: 'need', label: '社群排程與內容再利用，目前用哪些工具？缺什麼？' },
      { id: 'i3', type: 'scale', section: 'need', label: '「自動化（排程、連結檢查）」對你的重要程度', min: 1, max: 5, low: '不重要', high: '非常重要' },
      { id: 'i4', type: 'text', section: 'willingness', label: '若平台不抽佣、改收工具月費，你覺得合理的價格與內容是？' },
      { id: 'i5', type: 'single', section: 'profile', label: '主要經營平台', options: ['YouTube', 'Instagram', '部落格', 'TikTok', '其他'] },
    ] as Question[],
  },
} as const;
export type TemplateKey = keyof typeof TEMPLATES;

/** QA-15: templates and custom labels must not ask for minors' or sensitive data. */
const SENSITIVE = /身分證|姓名|地址|電話|email|生日|出生|病史|疾病|健康狀況|宗教|政治|性傾向|種族|收入多少|薪水|未成年/i;
export function assertNoSensitiveQuestions(qs: Question[]) {
  const bad = qs.filter((q) => SENSITIVE.test(q.label) && !/請勿填寫個資/.test(q.label));
  if (bad.length) throw new ProblemError('rule_violation', '問卷不得詢問個資或敏感資料', bad.map((q) => ({ path: q.id, message: q.label })));
}

/** Removes contact details and ID-like numbers from free text. */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[已移除]')
    .replace(/[A-Z][12]\d{8}/g, '[已移除]') // national ID before the digit rules below
    .replace(/\d{8,}/g, '[已移除]') // long digit runs (order numbers, IDs) before partial phone matches can leave fragments
    .replace(/(\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, '[已移除]')
    .replace(/\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{4}/g, '[已移除]')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim();
}

export function validateAnswers(qs: Question[], raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const errors: Array<{ path: string; message: string }> = [];
  for (const q of qs) {
    const v = raw[q.id];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue; // every question can be skipped
    if (q.type === 'single') {
      if (typeof v !== 'string' || !q.options.includes(v)) errors.push({ path: q.id, message: '選項不正確' }); else out[q.id] = v;
    } else if (q.type === 'multi') {
      const arr = Array.isArray(v) ? v : [v];
      if (!arr.every((x) => typeof x === 'string' && q.options.includes(x))) errors.push({ path: q.id, message: '選項不正確' }); else out[q.id] = [...new Set(arr)];
    } else if (q.type === 'scale') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < q.min || n > q.max) errors.push({ path: q.id, message: `請選 ${q.min}–${q.max}` }); else out[q.id] = n;
    } else {
      const t = redact(String(v)).slice(0, 500);
      if (t) out[q.id] = t;
    }
  }
  for (const k of Object.keys(raw)) if (!qs.some((q) => q.id === k)) errors.push({ path: k, message: '沒有這一題' });
  if (errors.length) throw new ProblemError('bad_request', '作答內容不正確', errors);
  if (!Object.keys(out).length) throw new ProblemError('bad_request', '請至少回答一題');
  return out;
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newWithdrawCode(): string {
  const c = Array.from({ length: 10 }, () => ALPHA[randomInt(ALPHA.length)]).join('');
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}
const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

// ── lifecycle (tenant) ────────────────────────────────────────────────────
export interface Survey {
  id: string; key: string; kind: 'survey' | 'interview'; template: string; title: string; intro: string; consent_version: string; questions: Question[];
  target_responses: number; min_group_size: number; market_id: string; state: 'draft' | 'open' | 'closed'; opens_at: string | null; closes_at: string | null;
  responses: number; withdrawn: number;
}

export async function createFromTemplate(q: Queryable, ctx: Ctx, input: { template: string; key: string; title?: string; target_responses: number; market_id: string; min_group_size?: number }) {
  need(ctx, 'radar:edit');
  const t = TEMPLATES[input.template as TemplateKey];
  if (!t) throw new ProblemError('bad_request', '沒有這個範本');
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(input.key)) throw new ProblemError('bad_request', '代稱只能用小寫英數與 -');
  if (!Number.isInteger(input.target_responses) || input.target_responses < 1 || input.target_responses > 5000) throw new ProblemError('bad_request', '目標份數 1–5000');
  assertNoSensitiveQuestions(t.questions);
  const dup = await q.query(`select 1 from surveys where tenant_id = app_tenant_id() and key = $1`, [input.key]);
  if (dup.rows.length) throw new ProblemError('conflict', '代稱已被使用');
  const r = await q.query<{ id: string }>(
    `insert into surveys (tenant_id, key, kind, template, title, intro, consent_version, questions, target_responses, min_group_size, market_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [ctx.tenantId, input.key, t.kind, input.template, (input.title || t.title).trim().slice(0, 80), t.intro, CONSENT_VERSION, JSON.stringify(t.questions),
      input.target_responses, input.min_group_size ?? 5, input.market_id, ctx.userId]);
  return { id: r.rows[0]!.id };
}

export async function openSurvey(q: Queryable, ctx: Ctx, id: string, opensAt: Date, closesAt: Date) {
  need(ctx, 'radar:manage');
  if (!(closesAt > opensAt)) throw new ProblemError('bad_request', '結束時間必須晚於開始時間');
  const r = await q.query(`update surveys set state = 'open', opens_at = $2, closes_at = $3 where id = $1 and tenant_id = app_tenant_id() and state = 'draft' returning id`,
    [id, opensAt.toISOString(), closesAt.toISOString()]);
  if (!r.rows.length) throw new ProblemError('conflict', '只有草稿可以開放');
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'radar.survey.open',$3,'succeeded')`, [ctx.tenantId, ctx.userId, `surveys/${id}`]);
}

export async function closeSurvey(q: Queryable, ctx: Ctx, id: string) {
  need(ctx, 'radar:manage');
  const r = await q.query(`update surveys set state = 'closed', closes_at = least(closes_at, now()) where id = $1 and tenant_id = app_tenant_id() and state = 'open' returning id`, [id]);
  if (!r.rows.length) throw new ProblemError('conflict', '只有開放中的問卷可以結束');
}

export async function listSurveys(q: Queryable): Promise<Survey[]> {
  return (await q.query<Survey>(
    `select s.id, s.key, s.kind, s.template, s.title, s.intro, s.consent_version, s.questions, s.target_responses, s.min_group_size, s.market_id, s.state, s.opens_at, s.closes_at,
            (select count(*)::int from survey_responses r where r.survey_id = s.id and r.withdrawn_at is null) as responses,
            (select count(*)::int from survey_responses r where r.survey_id = s.id and r.withdrawn_at is not null) as withdrawn
       from surveys s where s.tenant_id = app_tenant_id() order by s.created_at desc, s.key`)).rows;
}

/** Interview notes are entered by staff with a participant code (no names). */
export async function recordInterview(q: Queryable, ctx: Ctx, surveyId: string, participantCode: string, raw: Record<string, unknown>) {
  need(ctx, 'radar:edit');
  if (!/^P\d{2,3}$/.test(participantCode)) throw new ProblemError('bad_request', '受訪者編號格式為 P01、P02…（不可用姓名）');
  const s = (await q.query<{ questions: Question[]; consent_version: string; kind: string; state: string }>(
    `select questions, consent_version, kind, state from surveys where id = $1 and tenant_id = app_tenant_id()`, [surveyId])).rows[0];
  if (!s || s.kind !== 'interview') throw new ProblemError('not_found', 'interview guide not found');
  if (s.state !== 'open') throw new ProblemError('conflict', '訪談尚未開放或已結束');
  const dup = await q.query(`select 1 from survey_responses where survey_id = $1 and participant_code = $2 and withdrawn_at is null`, [surveyId, participantCode]);
  if (dup.rows.length) throw new ProblemError('conflict', '這位受訪者已有紀錄');
  const answers = validateAnswers(s.questions, raw);
  await q.query(`insert into survey_responses (tenant_id, survey_id, answers, consent_version, participant_code) values ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, surveyId, JSON.stringify(answers), s.consent_version, participantCode]);
}

// ── public ────────────────────────────────────────────────────────────────
export interface PublicSurvey { id: string; key: string; title: string; intro: string; consent_version: string; questions: Question[]; closes_at: string }

export async function getOpenSurvey(q: Queryable, key: string): Promise<PublicSurvey | null> {
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(key)) return null;
  return (await q.query<PublicSurvey>(
    `select s.id, s.key, s.title, s.intro, s.consent_version, s.questions, s.closes_at from surveys s
       join tenants t on t.id = s.tenant_id and t.kind = 'official'
      where s.key = $1 and s.state = 'open' and s.kind = 'survey' and now() between s.opens_at and s.closes_at`, [key])).rows[0] ?? null;
}

/** Anonymous submission. Returns the withdrawal code (shown once; only its hash is stored). */
export async function submitSurvey(q: Queryable, input: { key: string; answers: Record<string, unknown>; adult: boolean; consent: boolean; consentVersion: string; submitter: string }) {
  if (!input.adult) throw new ProblemError('bad_request', '本問卷僅限年滿 18 歲');
  if (!input.consent) throw new ProblemError('bad_request', '請先閱讀並同意研究說明');
  const s = await getOpenSurvey(q, input.key);
  if (!s) throw new ProblemError('not_found', '問卷不存在或已結束');
  const answers = validateAnswers(s.questions, input.answers);
  const code = newWithdrawCode();
  try {
    await q.query(`select submit_survey_response($1,$2,$3,$4,$5)`, [s.id, JSON.stringify(answers), input.consentVersion, input.submitter, hash(normCode(code))]);
  } catch (e) {
    const c = (e as { code?: string }).code;
    if (c === 'P0001') throw new ProblemError('conflict', '你已經填過這份問卷了，謝謝！');
    if (c === 'P0002') throw new ProblemError('not_found', '問卷不存在或已結束');
    if (c === '22023') throw new ProblemError('bad_request', '研究說明已更新，請重新整理後再送出');
    throw e;
  }
  return { withdraw_code: code };
}

export async function withdrawSurvey(q: Queryable, code: string): Promise<boolean> {
  const n = normCode(code);
  if (n.length !== 10) return false;
  return (await q.query<{ ok: boolean }>(`select withdraw_survey_response($1) as ok`, [hash(n)])).rows[0]?.ok ?? false;
}

// ── report (aggregate only) ───────────────────────────────────────────────
export type Cell = { label: string; count: number | null; pct: number | null };
export interface QuestionReport { id: string; label: string; type: Question['type']; section: Section; answered: number | null; cells: Cell[]; mean: number | null; text_count?: number }
export interface SurveyReport { n: number; withdrawn: number; k: number; suppressed: boolean; sections: Array<{ section: Section; questions: QuestionReport[] }> }

/**
 * Aggregates non-withdrawn answers. With fewer than k responses nothing is shown; any option chosen by
 * fewer than k people is shown as "< k" (count null). Free-text answers are only counted here.
 */
export async function surveyReport(q: Queryable, surveyId: string): Promise<SurveyReport> {
  const s = (await q.query<{ questions: Question[]; min_group_size: number }>(`select questions, min_group_size from surveys where id = $1 and tenant_id = app_tenant_id()`, [surveyId])).rows[0];
  if (!s) throw new ProblemError('not_found', 'survey not found');
  const rows = (await q.query<{ answers: Record<string, unknown>; withdrawn_at: string | null }>(`select answers, withdrawn_at from survey_responses where survey_id = $1`, [surveyId])).rows;
  const live = rows.filter((r) => !r.withdrawn_at).map((r) => r.answers);
  const k = s.min_group_size;
  const n = live.length;
  const suppressed = n < k;
  const keep = (c: number) => (c >= k ? c : null);
  const qr = (qq: Question): QuestionReport => {
    const vals = live.map((a) => a[qq.id]).filter((v) => v !== undefined);
    const answered = keep(vals.length);
    const base = { id: qq.id, label: qq.label, type: qq.type, section: qq.section, answered: suppressed ? null : answered };
    if (suppressed) return { ...base, cells: [], mean: null };
    if (qq.type === 'text') return { ...base, cells: [], mean: null, text_count: keep(vals.length) ?? undefined };
    const labels = qq.type === 'scale' ? Array.from({ length: qq.max - qq.min + 1 }, (_, i) => String(qq.min + i)) : qq.options;
    const count = (l: string) => vals.filter((v) => (Array.isArray(v) ? v.includes(l) : String(v) === l)).length;
    const cells = labels.map((l) => { const c = keep(count(l)); return { label: l, count: c, pct: c == null || !vals.length ? null : Math.round((c / vals.length) * 1000) / 10 }; });
    const mean = qq.type === 'scale' && vals.length >= k ? Math.round((vals.reduce((a: number, v) => a + Number(v), 0) / vals.length) * 100) / 100 : null;
    return { ...base, cells, mean };
  };
  const sections = (['need', 'willingness', 'profile'] as Section[]).map((sec) => ({ section: sec, questions: s.questions.filter((qq) => qq.section === sec).map(qr) }))
    .filter((x) => x.questions.length);
  return { n, withdrawn: rows.length - n, k, suppressed, sections };
}

/** Redacted free-text answers for researchers (radar:manage), shuffled and without timestamps. */
export async function textAnswers(q: Queryable, ctx: Ctx, surveyId: string, questionId: string): Promise<string[]> {
  need(ctx, 'radar:manage');
  const s = (await q.query<{ min_group_size: number }>(`select min_group_size from surveys where id = $1 and tenant_id = app_tenant_id()`, [surveyId])).rows[0];
  if (!s) throw new ProblemError('not_found', 'survey not found');
  const rows = (await q.query<{ t: string }>(
    `select answers->>$2 as t from survey_responses where survey_id = $1 and withdrawn_at is null and answers ? $2 order by md5(id::text)`, [surveyId, questionId])).rows;
  return rows.length >= s.min_group_size ? rows.map((r) => r.t) : [];
}
