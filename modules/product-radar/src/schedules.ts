import { randomUUID } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import { withTenant, type Db, type Queryable } from '@sr/db';
import type { AffiliateAdapter } from './adapter.ts';
import { createSearchJob, gate, normalizeSearchInput, type SearchInput } from './index.ts';

/**
 * PR-008 + PR-UI-05: scheduled re-searches. A schedule belongs to the workspace (FORCE RLS) and stores the normalised
 * query. The runner (owner connection, cron) claims due schedules, runs each one inside withTenant with a deterministic
 * Idempotency-Key per run slot (a retried slot reuses its job, never a second search), and decides what happens next:
 * - success / partial success → next slot (daily or weekly), failures reset;
 * - every provider rate-limited → retry at the next hour, NOT a failure;
 * - the workspace's daily budget used up → retry in an hour, NOT a failure;
 * - failure → exponential back-off (15 min, doubling, max 6 h); after MAX_FAILURES in a row the schedule pauses and the
 *   workspace gets a notice (`product_radar.schedule_paused.v1`, IDs only).
 */
type Ctx = { tenantId: string; userId: string };
export const MAX_SCHEDULES = 10;
export const MAX_FAILURES = 5;
/** scheduled runs per workspace per 24 hours (interactive searches are limited by the provider quota only) */
export const DAILY_SCHEDULED_RUNS = 20;
const CADENCE_MS = { daily: 86_400_000, weekly: 7 * 86_400_000 } as const;
export type Cadence = keyof typeof CADENCE_MS;
export const CADENCE_LABEL: Record<Cadence, string> = { daily: '每天', weekly: '每週' };
export const LAST_STATE_LABEL: Record<string, string> = {
  succeeded: '完成', partial_success: '部分完成', failed: '失敗', rate_limited: '平台額度已滿，下個小時再試', budget_exceeded: '今日定時搜尋次數已滿，稍後再試',
};
export const PAUSED_REASON_LABEL: Record<string, string> = { manual: '手動暫停', too_many_failures: `連續失敗 ${MAX_FAILURES} 次，自動暫停` };

const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);
const cleanName = (s: string) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F<>​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

export interface ScheduleRow {
  id: string; name: string; query: Required<SearchInput>; cadence: Cadence; status: 'active' | 'paused'; paused_reason: string | null;
  next_run_at: string; last_run_at: string | null; last_job_id: string | null; last_state: string | null; consecutive_failures: number; created_at: string;
}

export async function listSchedules(q: Queryable): Promise<ScheduleRow[]> {
  return (await q.query<ScheduleRow>(
    `select id, name, query, cadence, status, paused_reason, next_run_at, last_run_at, last_job_id, last_state, consecutive_failures, created_at
       from pr_scheduled_searches order by status, next_run_at`)).rows
    .map((r) => ({ ...r, next_run_at: iso(r.next_run_at)!, last_run_at: iso(r.last_run_at), created_at: iso(r.created_at)! }));
}

/** First run: `firstRunAt` if given (must be in the future), otherwise in 5 minutes. */
export async function createSchedule(q: Queryable, ctx: Ctx, input: { name: string; cadence: string; query: SearchInput; firstRunAt?: Date | null }, now = new Date()): Promise<string> {
  const name = cleanName(input.name);
  if (!name || Array.from(name).length > 60) throw new ProblemError('bad_request', '名稱必填，最多 60 字');
  if (!(input.cadence in CADENCE_MS)) throw new ProblemError('bad_request', '頻率要是每天或每週');
  const query = normalizeSearchInput(input.query);
  let runnable = 0;
  for (const p of query.providers) if ((await gate(q, p, 'search')).ok) runnable++;
  if (!runnable) throw new ProblemError('rule_violation', '選的平台目前都不能搜尋（需要平台授權），定時搜尋不會有結果');
  if ((await q.query<{ n: number }>(`select count(*)::int as n from pr_scheduled_searches`)).rows[0]!.n >= MAX_SCHEDULES) {
    throw new ProblemError('rule_violation', `每個工作空間最多 ${MAX_SCHEDULES} 個定時搜尋`);
  }
  const first = input.firstRunAt ?? new Date(now.getTime() + 5 * 60_000);
  if (Number.isNaN(first.getTime()) || first.getTime() < now.getTime()) throw new ProblemError('bad_request', '第一次執行時間要在未來');
  try {
    const id = (await q.query<{ id: string }>(
      `insert into pr_scheduled_searches (tenant_id, name, query, cadence, next_run_at, created_by) values ($1,$2,$3,$4,$5,$6) returning id`,
      [ctx.tenantId, name, JSON.stringify(query), input.cadence, first.toISOString(), ctx.userId])).rows[0]!.id;
    await audit(q, ctx, 'product_radar.schedule_create', `pr_scheduled_searches/${id}`);
    return id;
  } catch (e) {
    if (/unique|duplicate/i.test((e as Error).message)) throw new ProblemError('conflict', '已經有同名的定時搜尋');
    throw e;
  }
}

/** Pause or resume. Resuming clears the failure count and runs again in 5 minutes. */
export async function setScheduleStatus(q: Queryable, ctx: Ctx, id: string, active: boolean, now = new Date()): Promise<void> {
  const r = active
    ? await q.query(`update pr_scheduled_searches set status = 'active', paused_reason = null, consecutive_failures = 0, next_run_at = $2, updated_at = now() where id = $1 returning 1`,
      [id, new Date(now.getTime() + 5 * 60_000).toISOString()])
    : await q.query(`update pr_scheduled_searches set status = 'paused', paused_reason = 'manual', updated_at = now() where id = $1 and status = 'active' returning 1`, [id]);
  if (!r.rows.length) throw new ProblemError('not_found', 'schedule not found');
  await audit(q, ctx, active ? 'product_radar.schedule_resume' : 'product_radar.schedule_pause', `pr_scheduled_searches/${id}`);
}

export async function deleteSchedule(q: Queryable, ctx: Ctx, id: string): Promise<void> {
  if (!(await q.query(`delete from pr_scheduled_searches where id = $1 returning 1`, [id])).rows.length) throw new ProblemError('not_found', 'schedule not found');
  await audit(q, ctx, 'product_radar.schedule_delete', `pr_scheduled_searches/${id}`);
}

/** The next slot after `from`, skipping slots already in the past (a long outage never causes a burst of runs). */
export function nextSlot(from: Date, cadence: Cadence, now: Date): Date {
  const step = CADENCE_MS[cadence];
  let t = from.getTime() + step;
  if (t <= now.getTime()) t += Math.ceil((now.getTime() - t) / step) * step || step;
  return new Date(t);
}
/** Back-off after the n-th failure in a row: 15 min, 30, 60 … capped at 6 hours. */
export const backoffMs = (n: number) => Math.min(15 * 60_000 * 2 ** Math.max(0, n - 1), 6 * 3_600_000);

export interface ScheduleRunResult { claimed: number; succeeded: number; rate_limited: number; budget_exceeded: number; failed: number; paused: number }

export async function runScheduledSearches(db: Db, adapters: Record<string, AffiliateAdapter>, now = new Date()): Promise<ScheduleRunResult> {
  const res: ScheduleRunResult = { claimed: 0, succeeded: 0, rate_limited: 0, budget_exceeded: 0, failed: 0, paused: 0 };
  // claim: push next_run_at out by a 10-minute lease so a concurrent runner skips these rows
  const due = await db.transaction(async (tx) => {
    const rows = (await tx.query<{ id: string; tenant_id: string; created_by: string; query: SearchInput; cadence: Cadence; next_run_at: string; consecutive_failures: number }>(
      `select s.id, s.tenant_id, s.created_by, s.query, s.cadence, s.next_run_at, s.consecutive_failures
         from pr_scheduled_searches s join tenants t on t.id = s.tenant_id
        where s.status = 'active' and s.next_run_at <= $1 and t.status = 'active'
        order by s.next_run_at limit 20 for update of s skip locked`, [now.toISOString()])).rows;
    for (const r of rows) await tx.query(`update pr_scheduled_searches set next_run_at = $2 where id = $1`, [r.id, new Date(now.getTime() + 10 * 60_000).toISOString()]);
    return rows;
  });
  res.claimed = due.length;
  for (const s of due) {
    const slot = new Date(s.next_run_at);
    const key = `sched_${s.id.replace(/-/g, '')}_${Math.floor(slot.getTime() / 60_000)}`;
    const ctx = { tenantId: s.tenant_id, userId: s.created_by };
    let outcome: 'succeeded' | 'partial_success' | 'failed' | 'rate_limited' | 'budget_exceeded';
    let jobId: string | null = null;
    try {
      const used = (await db.query<{ n: number }>(
        `select count(*)::int as n from pr_search_jobs where tenant_id = $1 and idempotency_key like 'sched\\_%' and created_at > $2::timestamptz - interval '24 hours'`,
        [s.tenant_id, now.toISOString()])).rows[0]!.n;
      const reused = (await db.query(`select 1 from pr_search_jobs where tenant_id = $1 and idempotency_key = $2`, [s.tenant_id, key])).rows.length > 0;
      if (used >= DAILY_SCHEDULED_RUNS && !reused) outcome = 'budget_exceeded';
      else {
        const job = await withTenant(db, ctx, (q) => createSearchJob(q, ctx, s.query, key, adapters));
        jobId = job.job_id;
        outcome = job.state === 'failed' && job.provider_errors.length > 0 && job.provider_errors.every((e) => e.code === 'RATE_LIMITED')
          ? 'rate_limited' : (job.state as 'succeeded' | 'partial_success' | 'failed');
      }
    } catch (e) {
      if (!(e instanceof ProblemError)) console.error('[product-radar] scheduled search failed', s.id, (e as Error).message);
      outcome = 'failed';
    }
    const nextHour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 + 3_600_000);
    if (outcome === 'succeeded' || outcome === 'partial_success') {
      res.succeeded++;
      await db.query(`update pr_scheduled_searches set next_run_at = $2, last_run_at = $3, last_job_id = $4, last_state = $5, consecutive_failures = 0, updated_at = now() where id = $1`,
        [s.id, nextSlot(slot, s.cadence, now).toISOString(), now.toISOString(), jobId, outcome]);
    } else if (outcome === 'rate_limited' || outcome === 'budget_exceeded') {
      res[outcome]++;
      await db.query(`update pr_scheduled_searches set next_run_at = $2, last_run_at = $3, last_job_id = coalesce($4, last_job_id), last_state = $5, updated_at = now() where id = $1`,
        [s.id, (outcome === 'rate_limited' ? nextHour : new Date(now.getTime() + 3_600_000)).toISOString(), now.toISOString(), jobId, outcome]);
    } else {
      res.failed++;
      const n = s.consecutive_failures + 1;
      if (n >= MAX_FAILURES) {
        res.paused++;
        await db.transaction(async (tx) => {
          await tx.query(`update pr_scheduled_searches set status = 'paused', paused_reason = 'too_many_failures', consecutive_failures = $2, last_run_at = $3,
                            last_job_id = coalesce($4, last_job_id), last_state = 'failed', updated_at = now() where id = $1`, [s.id, n, now.toISOString(), jobId]);
          await tx.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'product_radar.schedule_paused.v1',$4,$5)`,
            [randomUUID(), s.tenant_id, s.id, Math.floor(now.getTime() / 1000), JSON.stringify({ schedule_id: s.id })]);
        });
      } else {
        await db.query(`update pr_scheduled_searches set next_run_at = $2, consecutive_failures = $3, last_run_at = $4, last_job_id = coalesce($5, last_job_id), last_state = 'failed',
                          updated_at = now() where id = $1`, [s.id, new Date(now.getTime() + backoffMs(n)).toISOString(), n, now.toISOString(), jobId]);
      }
    }
  }
  return res;
}

/** Dev desk helper: the next due time of the workspace's active schedules (to "jump the clock" in development). */
export async function nextScheduledRun(q: Queryable): Promise<string | null> {
  return iso((await q.query<{ t: string | null }>(`select min(next_run_at) as t from pr_scheduled_searches where status = 'active'`)).rows[0]?.t ?? null);
}

// ── PR-UI-11 operations overview (owner connection, official workspace): counts and resource codes only ──
export async function radarOpsOverview(db: Queryable, now = new Date()) {
  const at = now.toISOString();
  const usage = (await db.query<{ provider_code: string; name: string; hourly_requests: number; daily_requests: number; used_hour: number; used_day: number }>(
    `select p.code as provider_code, p.name, l.hourly_requests, l.daily_requests,
            coalesce((select requests from pr_provider_usage u where u.provider_code = p.code and u.hour = date_trunc('hour', $1::timestamptz)), 0)::int as used_hour,
            coalesce((select sum(requests) from pr_provider_usage u where u.provider_code = p.code and u.hour > date_trunc('hour', $1::timestamptz) - interval '24 hours'), 0)::int as used_day
       from pr_providers p join pr_provider_limits l on l.provider_code = p.code order by p.sort, p.code`, [at])).rows;
  const schedules = (await db.query<{ status: string; last_state: string | null; n: number }>(
    `select status, last_state, count(*)::int as n from pr_scheduled_searches group by status, last_state order by status, last_state`)).rows;
  const overdue = (await db.query<{ n: number }>(
    `select count(*)::int as n from pr_scheduled_searches where status = 'active' and next_run_at < $1::timestamptz - interval '30 minutes'`, [at])).rows[0]!.n;
  const jobs = (await db.query<{ state: string; n: number }>(
    `select state, count(*)::int as n from pr_search_jobs where created_at > $1::timestamptz - interval '24 hours' group by state order by state`, [at])).rows;
  const actions = (await db.query<{ action: string; tenant_slug: string; n: number }>(
    `select a.action, coalesce(t.slug, '—') as tenant_slug, count(*)::int as n from audit_events a left join tenants t on t.id = a.tenant_id
      where a.action like 'product\\_radar.%' and a.created_at > $1::timestamptz - interval '7 days'
      group by a.action, t.slug order by a.action, t.slug`, [at])).rows;
  return { usage, schedules, overdue, jobs, actions };
}
