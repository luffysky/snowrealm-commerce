/** Product Radar PR-008 + PR-UI-05/11: provider rate limits, scheduled searches (idempotent slots, back-off, pause, budget), ops overview. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  backoffMs, createSchedule, createSearchJob, deleteSchedule, listSchedules, mockAdapter, nextSlot, ProviderError, radarOpsOverview, runScheduledSearches,
  setProviderLimits, setScheduleStatus, DAILY_SCHEDULED_RUNS, MAX_FAILURES, MAX_SCHEDULES, type AffiliateAdapter,
} from '@sr/product-radar';
import { IDS, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const STAFF = { officialTenantId: IDS.tenants.official, userId: IDS.users.official };
const ok = { mock_tw: mockAdapter() };
const broken: Record<string, AffiliateAdapter> = { mock_tw: { ...mockAdapter(), async search() { throw new ProviderError('STALE_DATA', 'upstream down'); } } };
const Q = { market: 'TW', keywords: '充電器', providers: ['mock_tw'] };
const at = (iso: string) => new Date(iso);

describe('product radar rate limits', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('each provider call takes one unit of quota; over the hourly limit the provider is skipped as RATE_LIMITED', async () => {
    await setProviderLimits(db, STAFF, 'mock_tw', 2, 10);
    const r1 = await withTenant(db, B, (q) => createSearchJob(q, B, Q, 'quota-key-001', ok));
    const r2 = await withTenant(db, B, (q) => createSearchJob(q, B, Q, 'quota-key-002', ok));
    const r3 = await withTenant(db, B, (q) => createSearchJob(q, B, Q, 'quota-key-003', ok));
    expect([r1.state, r2.state, r3.state]).toEqual(['succeeded', 'succeeded', 'failed']);
    expect(r3.provider_errors).toEqual([expect.objectContaining({ provider: 'mock_tw', code: 'RATE_LIMITED' })]);
    // the same key again reuses the job and takes no quota
    expect((await withTenant(db, B, (q) => createSearchJob(q, B, Q, 'quota-key-001', ok))).reused).toBe(true);
    // limits and usage are platform data: the runtime role cannot change them
    await expect(withTenant(db, B, (q) => q.query(`update pr_provider_limits set hourly_requests = 1000`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(db, B, (q) => q.query(`delete from pr_provider_usage`))).rejects.toThrow(/permission denied/);
    await expect(setProviderLimits(db, STAFF, 'mock_tw', 10, 5)).rejects.toThrow(/不能小於/);
    const ops = await radarOpsOverview(db);
    expect(ops.usage.find((u) => u.provider_code === 'mock_tw')).toMatchObject({ used_hour: 2, hourly_requests: 2 });
  });
});

describe('product radar scheduled searches', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });
  const make = (ctx = B, name = '每天看充電器', firstRunAt = at('2030-01-01T01:00:00Z')) =>
    withTenant(db, ctx, (q) => createSchedule(q, ctx, { name, cadence: 'daily', query: Q, firstRunAt }, at('2030-01-01T00:00:00Z')));
  const row = async (id: string, ctx = B) => (await withTenant(db, ctx, (q) => listSchedules(q))).find((s) => s.id === id)!;

  it('slots and back-off: a missed slot is skipped, never replayed in a burst', () => {
    expect(nextSlot(at('2030-01-01T01:00:00Z'), 'daily', at('2030-01-01T01:05:00Z')).toISOString()).toBe('2030-01-02T01:00:00.000Z');
    expect(nextSlot(at('2030-01-01T01:00:00Z'), 'daily', at('2030-01-05T03:00:00Z')).toISOString()).toBe('2030-01-06T01:00:00.000Z');
    expect(nextSlot(at('2030-01-01T01:00:00Z'), 'weekly', at('2030-01-01T02:00:00Z')).toISOString()).toBe('2030-01-08T01:00:00.000Z');
    expect([1, 2, 3, 6, 10].map((n) => backoffMs(n) / 60_000)).toEqual([15, 30, 60, 360, 360]);
  });

  it('creation is validated, private to the workspace and capped', async () => {
    await expect(withTenant(db, B, (q) => createSchedule(q, B, { name: 'x', cadence: 'daily', query: { ...Q, providers: ['shopee_tw'] } }))).rejects.toThrow(/都不能搜尋/);
    await expect(withTenant(db, B, (q) => createSchedule(q, B, { name: 'x', cadence: 'hourly', query: Q }))).rejects.toThrow(/頻率/);
    await expect(withTenant(db, B, (q) => createSchedule(q, B, { name: 'x', cadence: 'daily', query: Q, firstRunAt: at('2000-01-01T00:00:00Z') }))).rejects.toThrow(/未來/);
    const id = await make();
    await expect(make()).rejects.toThrow(/同名/);
    expect(await withTenant(db, OFF, (q) => listSchedules(q))).toEqual([]);
    await expect(withTenant(db, OFF, (q) => deleteSchedule(q, OFF, id))).rejects.toThrow(/not found/);
    for (let i = 1; i < MAX_SCHEDULES; i++) await make(B, `清單 ${i}`);
    await expect(make(B, '第 11 個')).rejects.toThrow(/最多/);
  });

  it('a due schedule runs once per slot with a deterministic key, then moves to the next slot', async () => {
    const id = await make();
    expect(await runScheduledSearches(db, ok, at('2030-01-01T00:59:00Z'))).toMatchObject({ claimed: 0 }); // not due yet
    expect(await runScheduledSearches(db, ok, at('2030-01-01T01:02:00Z'))).toMatchObject({ claimed: 1, succeeded: 1 });
    let s = await row(id);
    expect(s).toMatchObject({ last_state: 'succeeded', consecutive_failures: 0, next_run_at: '2030-01-02T01:00:00.000Z' });
    expect(await runScheduledSearches(db, ok, at('2030-01-01T01:03:00Z'))).toMatchObject({ claimed: 0 }); // nothing twice
    // the same slot run again (e.g. after a crash before the row was updated) reuses its job: still one job
    await db.query(`update pr_scheduled_searches set next_run_at = '2030-01-01T01:00:00Z' where id = $1`, [id]);
    await runScheduledSearches(db, ok, at('2030-01-01T01:10:00Z'));
    expect((await db.query<{ n: number }>(`select count(*)::int as n from pr_search_jobs where idempotency_key like 'sched\\_%'`)).rows[0]!.n).toBe(1);
    s = await row(id);
    expect(s.last_job_id).toBeTruthy();
  });

  it('failures back off and pause after MAX_FAILURES with a notice event; resume clears the count', async () => {
    const id = await make();
    let now = at('2030-01-01T01:00:00Z');
    for (let i = 1; i <= MAX_FAILURES; i++) {
      const r = await runScheduledSearches(db, broken, now);
      expect(r.failed).toBe(1);
      const s = await row(id);
      if (i < MAX_FAILURES) {
        expect(s).toMatchObject({ status: 'active', consecutive_failures: i, last_state: 'failed' });
        expect(new Date(s.next_run_at).getTime() - now.getTime()).toBe(backoffMs(i));
        now = new Date(s.next_run_at);
      } else {
        expect(r.paused).toBe(1);
        expect(s).toMatchObject({ status: 'paused', paused_reason: 'too_many_failures', consecutive_failures: MAX_FAILURES });
      }
    }
    const ev = (await db.query<{ type: string; tenant_id: string; payload: { schedule_id: string } }>(`select type, tenant_id, payload from outbox where type = 'product_radar.schedule_paused.v1'`)).rows;
    expect(ev).toEqual([{ type: 'product_radar.schedule_paused.v1', tenant_id: B.tenantId, payload: { schedule_id: id } }]);
    expect(await runScheduledSearches(db, ok, at('2031-01-01T00:00:00Z'))).toMatchObject({ claimed: 0 }); // paused: never runs
    await withTenant(db, B, (q) => setScheduleStatus(q, B, id, true));
    expect(await row(id)).toMatchObject({ status: 'active', paused_reason: null, consecutive_failures: 0 });
  });

  it('a rate-limited run and a used-up daily budget retry later without counting as failures', async () => {
    const id = await make();
    await setProviderLimits(db, STAFF, 'mock_tw', 1, 1);
    await withTenant(db, OFF, (q) => createSearchJob(q, OFF, Q, 'use-the-quota', ok)); // the only unit this hour
    const r = await runScheduledSearches(db, ok, at('2030-01-01T01:20:00Z'));
    expect(r).toMatchObject({ rate_limited: 1, failed: 0 });
    expect(await row(id)).toMatchObject({ last_state: 'rate_limited', consecutive_failures: 0, next_run_at: '2030-01-01T02:00:00.000Z' });

    await setProviderLimits(db, STAFF, 'mock_tw', 600, 5000);
    for (let i = 0; i < DAILY_SCHEDULED_RUNS; i++) {
      await db.query(`insert into pr_search_jobs (tenant_id, idempotency_key, query_hash, query, state, requested_by, created_at) values ($1,$2,'h','{}','succeeded',$3,$4)`,
        [B.tenantId, `sched_filler_${i}`, B.userId, '2030-01-01T01:30:00Z']);
    }
    const r2 = await runScheduledSearches(db, ok, at('2030-01-01T02:01:00Z'));
    expect(r2).toMatchObject({ budget_exceeded: 1, failed: 0 });
    expect(await row(id)).toMatchObject({ last_state: 'budget_exceeded', consecutive_failures: 0, next_run_at: '2030-01-01T03:01:00.000Z' });
    const ops = await radarOpsOverview(db, at('2030-01-01T02:05:00Z'));
    expect(ops.schedules).toEqual([{ status: 'active', last_state: 'budget_exceeded', n: 1 }]);
  });
});
