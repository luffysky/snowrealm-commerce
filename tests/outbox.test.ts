/** SPEC §21: transactional outbox → at-least-once dispatch, backoff, DLQ, manual replay with version check, inbox de-dup. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { backoffDelayMs, dispatchOutbox, listOutbox, outboxStats, replayOutboxEvent, type OutboxConsumer, type OutboxEvent } from '@sr/core';
import { IDS, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const T = 'content.published.v1';
const mid = { random: () => 1 }; // no jitter: delay is exactly base × 2^(n-1)
const later = (ms: number) => new Date(Date.now() + ms);

async function emit(db: Db, o: { type?: string; aggregate?: string; version?: number; payload?: Record<string, unknown> } = {}): Promise<string> {
  const id = randomUUID();
  await db.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,$4,$5,$6)`,
    [id, IDS.tenants.official, o.aggregate ?? randomUUID(), o.type ?? T, o.version ?? 1, JSON.stringify(o.payload ?? { article_id: 'x' })]);
  return id;
}
const row = async (db: Db, id: string) => (await db.query<{ state: string; attempt: number; last_error: string | null; next_attempt_at: string; replay_count: number }>(
  `select state, attempt, last_error, next_attempt_at, replay_count from outbox where event_id = $1`, [id])).rows[0]!;

function recorder(name: string, types = [T]): OutboxConsumer & { seen: OutboxEvent[] } {
  const seen: OutboxEvent[] = [];
  return { name, types, seen, handle: async (e) => { seen.push(e); } };
}

describe('outbox dispatcher', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await db.query(`update outbox set state = 'sent'`); // ignore anything the seed emitted
  });

  it('delivers a pending event to its subscribers and marks it sent', async () => {
    const id = await emit(db, { version: 3, payload: { article_id: 'a1', revision: 3 } });
    const a = recorder('studio'), other = recorder('billing', ['subscription.changed.v1']);
    const r = await dispatchOutbox(db, [a, other]);
    expect(r).toMatchObject({ claimed: 1, sent: 1, retried: 0, dead: 0, deliveries: 1 });
    expect(a.seen).toHaveLength(1);
    expect(a.seen[0]).toMatchObject({ event_id: id, type: T, version: 3, attempt: 1, tenant_id: IDS.tenants.official, payload: { article_id: 'a1', revision: 3 } });
    expect(other.seen).toHaveLength(0);
    expect(await row(db, id)).toMatchObject({ state: 'sent', attempt: 1, last_error: null });
    expect((await dispatchOutbox(db, [a, other])).claimed).toBe(0); // nothing left
  });

  it('an event nobody subscribes to is closed without a delivery', async () => {
    const id = await emit(db, { type: 'policy.changed.v1' });
    expect(await dispatchOutbox(db, [recorder('studio')])).toMatchObject({ sent: 1, deliveries: 0 });
    expect((await row(db, id)).state).toBe('sent');
  });

  it('backoff doubles per attempt, is capped, and jitter stays within 50–100 %', () => {
    const o = { baseDelayMs: 1000, maxDelayMs: 10_000 };
    expect([1, 2, 3, 4, 5, 9].map((n) => backoffDelayMs(n, { ...o, random: () => 1 }))).toEqual([1000, 2000, 4000, 8000, 10_000, 10_000]);
    expect(backoffDelayMs(3, { ...o, random: () => 0 })).toBe(2000);
    for (let i = 0; i < 50; i++) { const d = backoffDelayMs(2, o); expect(d).toBeGreaterThanOrEqual(1000); expect(d).toBeLessThanOrEqual(2000); }
  });

  it('retries a failing event with exponential backoff, then succeeds', async () => {
    const id = await emit(db);
    let fail = 2;
    const c: OutboxConsumer = { name: 'flaky', types: [T], handle: async () => { if (fail-- > 0) throw new Error('downstream\n 503'); } };
    const opt = { ...mid, baseDelayMs: 60_000 };

    const t0 = new Date();
    expect(await dispatchOutbox(db, [c], { ...opt, now: t0 })).toMatchObject({ retried: 1, sent: 0 });
    let r = await row(db, id);
    expect(r).toMatchObject({ state: 'pending', attempt: 1, last_error: 'flaky: downstream 503' });
    expect(new Date(r.next_attempt_at).getTime() - t0.getTime()).toBe(60_000);

    expect((await dispatchOutbox(db, [c], { ...opt, now: new Date(t0.getTime() + 59_000) })).claimed).toBe(0); // not due yet

    const t1 = new Date(t0.getTime() + 61_000);
    expect(await dispatchOutbox(db, [c], { ...opt, now: t1 })).toMatchObject({ retried: 1 });
    r = await row(db, id);
    expect(new Date(r.next_attempt_at).getTime() - t1.getTime()).toBe(120_000);

    expect(await dispatchOutbox(db, [c], { ...opt, now: new Date(t1.getTime() + 121_000) })).toMatchObject({ sent: 1, deliveries: 1 });
    expect(await row(db, id)).toMatchObject({ state: 'sent', attempt: 3, last_error: null });
  });

  it('moves an event to the DLQ after maxAttempts and stops retrying it', async () => {
    const id = await emit(db);
    let calls = 0;
    const c: OutboxConsumer = { name: 'broken', types: [T], handle: async () => { calls++; throw new Error('x'.repeat(900)); } };
    const opt = { ...mid, maxAttempts: 3, baseDelayMs: 1000 };
    let now = new Date();
    for (let i = 0; i < 3; i++) { await dispatchOutbox(db, [c], { ...opt, now }); now = new Date(now.getTime() + 60_000); }
    const r = await row(db, id);
    expect(r).toMatchObject({ state: 'dead', attempt: 3 });
    expect(r.last_error!.length).toBe(500); // capped
    expect((await dispatchOutbox(db, [c], { ...opt, now: later(86_400_000) })).claimed).toBe(0);
    expect(calls).toBe(3);
    expect(await outboxStats(db)).toMatchObject({ dead: 1, pending: 0 });
    expect((await listOutbox(db, 'dead')).map((x) => x.event_id)).toEqual([id]);
  });

  it('inbox de-dup: a consumer that already handled the event is not called again when another one fails', async () => {
    const id = await emit(db);
    const good = recorder('analytics');
    let fail = true;
    const bad: OutboxConsumer = { name: 'studio', types: [T], handle: async () => { if (fail) throw new Error('nope'); } };
    expect(await dispatchOutbox(db, [good, bad], mid)).toMatchObject({ retried: 1, deliveries: 1 });
    fail = false;
    expect(await dispatchOutbox(db, [good, bad], { ...mid, now: later(3_600_000) })).toMatchObject({ sent: 1, deliveries: 1, duplicates: 1 });
    expect(good.seen).toHaveLength(1);
    expect((await db.query<{ consumer: string }>(`select consumer from inbox where event_id = $1 order by consumer`, [id])).rows.map((x) => x.consumer)).toEqual(['analytics', 'studio']);
  });

  it('a failed handler leaves no inbox row and none of its writes', async () => {
    const id = await emit(db);
    const c: OutboxConsumer = { name: 'writer', types: [T], handle: async (e, q) => {
      await q.query(`insert into audit_events (action, resource_ref, result) values ('test.half_done', $1, 'succeeded')`, [e.event_id]);
      throw new Error('after write');
    } };
    await dispatchOutbox(db, [c], mid);
    expect((await db.query(`select 1 from inbox where event_id = $1`, [id])).rows).toHaveLength(0);
    expect((await db.query(`select 1 from audit_events where action = 'test.half_done'`)).rows).toHaveLength(0);
  });

  it('keeps version order within an aggregate: a failing event holds back the next one', async () => {
    const agg = randomUUID();
    const v1 = await emit(db, { aggregate: agg, version: 1 }), v2 = await emit(db, { aggregate: agg, version: 2 });
    const otherAgg = await emit(db);
    let fail = true;
    const seen: number[] = [];
    const c: OutboxConsumer = { name: 'studio', types: [T], handle: async (e) => {
      if (e.aggregate_id !== agg) return;
      if (fail && e.version === 1) throw new Error('later');
      seen.push(e.version);
    } };
    await dispatchOutbox(db, [c], mid);
    expect((await row(db, v2)).attempt).toBe(0);          // not attempted
    expect((await row(db, otherAgg)).state).toBe('sent'); // other aggregates are not blocked
    fail = false;
    expect(await dispatchOutbox(db, [c], { ...mid, now: later(3_600_000) })).toMatchObject({ sent: 2 }); // v1, then v2 in the next round
    expect(seen).toEqual([1, 2]);
    expect((await row(db, v1)).state).toBe('sent');
  });

  it('a leased event is not picked up by a second run until the lease expires', async () => {
    const id = await emit(db);
    await db.query(`update outbox set locked_until = now() + interval '5 minutes' where event_id = $1`, [id]);
    expect((await dispatchOutbox(db, [recorder('studio')])).claimed).toBe(0);
    expect((await dispatchOutbox(db, [recorder('studio')], { now: later(6 * 60_000) })).sent).toBe(1);
  });

  it('rejects duplicate or malformed consumers', async () => {
    await expect(dispatchOutbox(db, [recorder('a'), recorder('a')])).rejects.toThrow(/twice/);
    await expect(dispatchOutbox(db, [recorder('a', ['content.published'])])).rejects.toThrow(/bad event type/);
  });

  describe('manual replay', () => {
    const staff = IDS.users.official;
    async function dead(o: Parameters<typeof emit>[1] = {}) {
      const id = await emit(db, o);
      await dispatchOutbox(db, [{ name: 'studio', types: [T], handle: async () => { throw new Error('boom'); } }], { maxAttempts: 1 });
      expect((await row(db, id)).state).toBe('dead');
      return id;
    }

    it('re-queues a dead event, audits it, and the event is then delivered', async () => {
      const id = await dead({ version: 2 });
      await replayOutboxEvent(db, staff, id, { expectedVersion: 2 });
      expect(await row(db, id)).toMatchObject({ state: 'pending', attempt: 0, last_error: null, replay_count: 1 });
      const a = (await db.query<{ actor_id: string; resource_ref: string }>(`select actor_id, resource_ref from audit_events where action = 'outbox.replay'`)).rows;
      expect(a).toEqual([{ actor_id: staff, resource_ref: `outbox/${id}@v2` }]);
      const c = recorder('studio');
      expect(await dispatchOutbox(db, [c])).toMatchObject({ sent: 1, deliveries: 1 });
      expect(c.seen[0]!.event_id).toBe(id);
    });

    it('verifies the version the operator saw', async () => {
      const id = await dead({ version: 2 });
      await expect(replayOutboxEvent(db, staff, id, { expectedVersion: 1 })).rejects.toMatchObject({ code: 'conflict' });
      expect((await row(db, id)).state).toBe('dead');
    });

    it('refuses a stale version when a newer one was already sent, unless confirmed', async () => {
      const agg = randomUUID();
      const old = await dead({ aggregate: agg, version: 1 });
      await emit(db, { aggregate: agg, version: 2 });
      await dispatchOutbox(db, [recorder('studio')]);
      expect((await listOutbox(db, 'dead'))[0]).toMatchObject({ event_id: old, superseded: true });
      await expect(replayOutboxEvent(db, staff, old, { expectedVersion: 1 })).rejects.toMatchObject({ code: 'rule_violation' });
      await replayOutboxEvent(db, staff, old, { expectedVersion: 1, allowSuperseded: true });
      expect((await row(db, old)).state).toBe('pending');
    });

    it('replaying a sent event reaches only consumers that have not handled it', async () => {
      const id = await emit(db);
      const first = recorder('studio');
      await dispatchOutbox(db, [first]);
      await replayOutboxEvent(db, staff, id, { expectedVersion: 1 });
      const added = recorder('newsletter');
      expect(await dispatchOutbox(db, [first, added])).toMatchObject({ sent: 1, deliveries: 1, duplicates: 1 });
      expect(first.seen).toHaveLength(1);
      expect(added.seen).toHaveLength(1);
    });

    it('rejects unknown, malformed and already queued events', async () => {
      await expect(replayOutboxEvent(db, staff, randomUUID(), { expectedVersion: 1 })).rejects.toMatchObject({ code: 'not_found' });
      await expect(replayOutboxEvent(db, staff, 'nope', { expectedVersion: 1 })).rejects.toMatchObject({ code: 'bad_request' });
      await expect(replayOutboxEvent(db, staff, await emit(db), { expectedVersion: 1 })).rejects.toMatchObject({ code: 'conflict' });
    });
  });

  it('the runtime role cannot read or write the inbox, and tenants still cannot see other tenants\' events', async () => {
    const id = await emit(db);
    const ctx = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
    await expect(withTenant(db, ctx, (q) => q.query(`select * from inbox`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(db, ctx, (q) => q.query(`insert into inbox (consumer, event_id) values ('x', gen_random_uuid())`))).rejects.toThrow(/permission denied/);
    expect((await withTenant(db, ctx, (q) => q.query(`select 1 from outbox where event_id = $1`, [id]))).rows).toHaveLength(0);
    await expect(withTenant(db, ctx, (q) => q.query(`update outbox set state = 'sent' where tenant_id = $1`, [ctx.tenantId]))).rejects.toThrow(/permission denied/);
  });
});
