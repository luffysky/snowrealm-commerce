import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';

/**
 * Outbox dispatcher (SPEC §21).
 *
 * - **At-least-once.** An event is retried until every subscribed consumer has handled it. Nothing here
 *   claims exactly-once: a consumer that calls an outside system must be idempotent on `event_id`.
 * - **Inbox de-dup.** A consumer's handler runs in one transaction together with its `inbox` row, so a
 *   consumer that only writes to this database handles each event once, even across retries and replays.
 * - **Backoff + DLQ.** A failed event waits `base × 2^(attempt-1)` (capped, with jitter). After
 *   `maxAttempts` it becomes `dead` and stays there until a person replays it.
 * - **Order.** Events of one aggregate and type go out in version order; a failing event holds back the
 *   later ones for that aggregate until it is sent or dead.
 */
export interface OutboxEvent<P = Record<string, unknown>> {
  event_id: string;
  type: string;
  tenant_id: string | null;
  aggregate_id: string;
  version: number;
  occurred_at: string;
  payload: P;
  /** 1 on the first delivery attempt. */
  attempt: number;
}

export interface OutboxConsumer {
  /** Stable name: it is the inbox key, so renaming a consumer makes it receive replayed events again. */
  name: string;
  /** Exact event types including the schema version, e.g. `content.published.v1`. */
  types: readonly string[];
  /** Runs inside the transaction that also records the inbox row. Throw to have the event retried. */
  handle(event: OutboxEvent, q: Queryable): Promise<void>;
}

export interface DispatchOptions {
  now?: Date;
  /** Events claimed per round. */
  batchSize?: number;
  /** Rounds per run (later events of an aggregate become due once the earlier one is sent). */
  maxRounds?: number;
  /** Delivery attempts before the event is moved to the DLQ. */
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** How long a claimed event is hidden from other dispatcher runs. */
  leaseMs?: number;
  /** 0..1, injectable for tests. */
  random?: () => number;
}

export interface DispatchResult {
  claimed: number;
  sent: number;
  retried: number;
  dead: number;
  /** Handler runs that completed in this run. */
  deliveries: number;
  /** Consumer/event pairs skipped because the inbox already had them. */
  duplicates: number;
}

export const OUTBOX_DEFAULTS = {
  batchSize: 50, maxRounds: 5, maxAttempts: 8, baseDelayMs: 30_000, maxDelayMs: 6 * 60 * 60_000, leaseMs: 5 * 60_000,
} as const;

const EVENT_TYPE = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+\.v[1-9]\d*$/;
const CONSUMER_NAME = /^[a-z][a-z0-9_.-]{0,79}$/;

/** Wait before the next attempt. `attempt` = number of failed attempts so far (>= 1). Jitter: 50–100 %. */
export function backoffDelayMs(attempt: number, opts: Pick<DispatchOptions, 'baseDelayMs' | 'maxDelayMs' | 'random'> = {}): number {
  const base = opts.baseDelayMs ?? OUTBOX_DEFAULTS.baseDelayMs;
  const max = opts.maxDelayMs ?? OUTBOX_DEFAULTS.maxDelayMs;
  const exp = Math.min(max, base * 2 ** Math.min(30, Math.max(0, attempt - 1)));
  const r = Math.min(1, Math.max(0, (opts.random ?? Math.random)()));
  return Math.round(exp * (0.5 + r / 2));
}

/** Error text kept for operators: one line, capped. Events carry IDs only, and so should errors. */
function errorText(consumer: string, err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return `${consumer}: ${msg}`.replace(/\s+/g, ' ').trim().slice(0, 500);
}

function assertConsumers(consumers: readonly OutboxConsumer[]) {
  const seen = new Set<string>();
  for (const c of consumers) {
    if (!CONSUMER_NAME.test(c.name)) throw new Error(`outbox consumer name invalid: ${c.name}`);
    if (seen.has(c.name)) throw new Error(`outbox consumer registered twice: ${c.name}`);
    seen.add(c.name);
    for (const t of c.types) if (!EVENT_TYPE.test(t)) throw new Error(`outbox consumer ${c.name}: bad event type ${t}`);
  }
}

type Claimed = Omit<OutboxEvent, 'attempt'> & { attempt: number };

/**
 * Delivers due events. Runs on the trusted connection (cron/worker), never on behalf of a tenant request.
 * Safe to run concurrently: rows are claimed with a lease and `SKIP LOCKED`.
 */
export async function dispatchOutbox(db: Db, consumers: readonly OutboxConsumer[], opts: DispatchOptions = {}): Promise<DispatchResult> {
  assertConsumers(consumers);
  const o = { ...OUTBOX_DEFAULTS, ...opts };
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const result: DispatchResult = { claimed: 0, sent: 0, retried: 0, dead: 0, deliveries: 0, duplicates: 0 };

  for (let round = 0; round < o.maxRounds; round++) {
    const claimed = (await db.query<Claimed>(
      `update outbox o set locked_until = $2
        where o.event_id in (
          select c.event_id from outbox c
           where c.state = 'pending' and c.next_attempt_at <= $1 and (c.locked_until is null or c.locked_until <= $1)
             and not exists (
               select 1 from outbox e
                where e.aggregate_id = c.aggregate_id and e.type = c.type and e.state = 'pending' and e.event_id <> c.event_id
                  and (e.version < c.version or (e.version = c.version and e.created_at < c.created_at)))
           order by c.created_at, c.event_id limit $3 for update skip locked)
        returning o.event_id, o.type, o.tenant_id, o.aggregate_id, o.version, o.created_at as occurred_at, o.payload, o.attempt`,
      [nowIso, new Date(now.getTime() + o.leaseMs).toISOString(), o.batchSize])).rows;
    if (claimed.length === 0) break;
    result.claimed += claimed.length;
    claimed.sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime());

    for (const row of claimed) {
      const attempt = row.attempt + 1;
      const event: OutboxEvent = { ...row, occurred_at: new Date(row.occurred_at).toISOString(), attempt };
      let failure: string | null = null;
      for (const c of consumers) {
        if (!c.types.includes(event.type)) continue;
        try {
          const handled = await db.transaction(async (tx) => {
            const first = await tx.query(`insert into inbox (consumer, event_id) values ($1,$2) on conflict do nothing returning event_id`, [c.name, event.event_id]);
            if (first.rows.length === 0) return false;
            await c.handle(event, tx);
            return true;
          });
          if (handled) result.deliveries++; else result.duplicates++;
        } catch (err) {
          failure = errorText(c.name, err);
          break; // retry the event; consumers that already succeeded are skipped through the inbox
        }
      }
      if (failure === null) {
        await db.query(`update outbox set state = 'sent', attempt = $2, sent_at = $3, locked_until = null, last_error = null where event_id = $1 and state = 'pending'`,
          [event.event_id, attempt, nowIso]);
        result.sent++;
      } else if (attempt >= o.maxAttempts) {
        await db.query(`update outbox set state = 'dead', attempt = $2, dead_at = $3, locked_until = null, last_error = $4 where event_id = $1 and state = 'pending'`,
          [event.event_id, attempt, nowIso, failure]);
        result.dead++;
      } else {
        await db.query(`update outbox set attempt = $2, next_attempt_at = $3, locked_until = null, last_error = $4 where event_id = $1 and state = 'pending'`,
          [event.event_id, attempt, new Date(now.getTime() + backoffDelayMs(attempt, o)).toISOString(), failure]);
        result.retried++;
      }
    }
  }
  return result;
}

// ── operator desk ───────────────────────────────────────────────────────
export type OutboxState = 'pending' | 'sent' | 'dead';

export interface OutboxRow {
  event_id: string; type: string; tenant_id: string | null; aggregate_id: string; version: number;
  state: OutboxState; attempt: number; last_error: string | null; replay_count: number;
  created_at: string; next_attempt_at: string; sent_at: string | null; dead_at: string | null;
  /** A newer version of the same aggregate and type has already been sent. */
  superseded: boolean;
}

/** Lists events for operators. Payloads are not returned: the desk shows IDs and delivery state only. */
export async function listOutbox(db: Db, state: OutboxState, limit = 100): Promise<OutboxRow[]> {
  const order = state === 'pending' ? 'o.next_attempt_at asc' : state === 'dead' ? 'o.dead_at desc nulls last' : 'o.sent_at desc nulls last';
  return (await db.query<OutboxRow>(
    `select o.event_id, o.type, o.tenant_id, o.aggregate_id, o.version, o.state, o.attempt, o.last_error, o.replay_count,
            o.created_at, o.next_attempt_at, o.sent_at, o.dead_at,
            exists (select 1 from outbox n where n.aggregate_id = o.aggregate_id and n.type = o.type and n.version > o.version and n.state = 'sent') as superseded
       from outbox o where o.state = $1 order by ${order}, o.event_id limit $2`,
    [state, Math.min(500, Math.max(1, Math.trunc(limit)))])).rows;
}

export interface OutboxStats { pending: number; retrying: number; sent: number; dead: number; oldest_pending_at: string | null }

export async function outboxStats(db: Db): Promise<OutboxStats> {
  const r = (await db.query<OutboxStats>(
    `select count(*) filter (where state = 'pending')::int as pending,
            count(*) filter (where state = 'pending' and attempt > 0)::int as retrying,
            count(*) filter (where state = 'sent')::int as sent,
            count(*) filter (where state = 'dead')::int as dead,
            min(created_at) filter (where state = 'pending') as oldest_pending_at
       from outbox`)).rows[0]!;
  return r;
}

export interface ReplayOptions {
  /** The version the operator saw. Replay is refused when the stored event differs. */
  expectedVersion: number;
  /** Replay although a newer version of the same aggregate was already sent (consumers must cope with stale events). */
  allowSuperseded?: boolean;
  now?: Date;
}

/**
 * Manual replay (SPEC §21 "人工 replay 並驗證版本"): puts a dead or sent event back in the queue.
 * The inbox is kept, so only consumers that have not handled the event receive it. Audited.
 */
export async function replayOutboxEvent(db: Db, staffId: string, eventId: string, opts: ReplayOptions): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)) throw new ProblemError('bad_request', '事件編號格式不正確');
  const now = (opts.now ?? new Date()).toISOString();
  await db.transaction(async (tx) => {
    const ev = (await tx.query<{ state: OutboxState; version: number; type: string; aggregate_id: string; tenant_id: string | null }>(
      `select state, version, type, aggregate_id, tenant_id from outbox where event_id = $1 for update`, [eventId])).rows[0];
    if (!ev) throw new ProblemError('not_found', '找不到這個事件');
    if (ev.state === 'pending') throw new ProblemError('conflict', '這個事件已經在佇列中');
    if (!EVENT_TYPE.test(ev.type)) throw new ProblemError('rule_violation', '事件類型沒有版本標記，無法重送');
    if (ev.version !== opts.expectedVersion) throw new ProblemError('conflict', '事件版本與畫面上的不一致，請重新整理後再試');
    if (!opts.allowSuperseded) {
      const newer = await tx.query(`select 1 from outbox where aggregate_id = $1 and type = $2 and version > $3 and state = 'sent' limit 1`, [ev.aggregate_id, ev.type, ev.version]);
      if (newer.rows.length) throw new ProblemError('rule_violation', '已有較新的版本送出；重送舊版本需要另外確認');
    }
    await tx.query(
      `update outbox set state = 'pending', attempt = 0, next_attempt_at = $2, locked_until = null, last_error = null, dead_at = null,
              replay_count = replay_count + 1 where event_id = $1`, [eventId, now]);
    await tx.query(`insert into audit_events (actor_id, tenant_id, action, resource_ref, result) values ($1,$2,'outbox.replay',$3,'succeeded')`,
      [staffId, ev.tenant_id, `outbox/${eventId}@v${ev.version}`]);
  });
}
