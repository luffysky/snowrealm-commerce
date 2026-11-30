import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';

/**
 * Data retention (SPEC §19). Runs on the trusted connection (cron or the platform desk), one transaction per
 * policy with a single cutoff, so a rollup and its delete always agree. Never touched: the deletion ledger,
 * consent records, privacy requests, pending / dead outbox events, and privacy / governance / retention audit rows.
 */
export type RetentionKey = 'events_raw' | 'audit_general' | 'outbox_sent' | 'inbox_orphaned' | 'preview_tokens' | 'comments_rejected' | 'notifications_read' | 'mock_channel_posts' | 'copy_ai_usage' | 'pr_search_jobs' | 'pr_provider_usage' | 'pr_conversions';

export interface RetentionPolicy { key: RetentionKey; days: number; min_days: number; max_days: number; enabled: boolean; description: string; updated_at: string }
export interface RetentionResult { cutoff: string; deleted: number; rolled_up?: number; skipped?: boolean }
export type RetentionRun = { id: string; trigger: 'cron' | 'manual'; ran_at: string; results: Partial<Record<RetentionKey, RetentionResult>> };

/** Audit actions that are kept regardless of age (legal / governance evidence). */
export const AUDIT_KEEP = ['privacy.%', 'site.suspend', 'site.lift_suspension', 'retention.%'] as const;

const PURGE: Record<RetentionKey, (q: Queryable, cutoff: string) => Promise<{ deleted: number; rolled_up?: number }>> = {
  async events_raw(q, cutoff) {
    const r = await q.query<{ n: number }>(
      `with rolled as (
         insert into event_daily_counts (tenant_id, day, type, link_id, market, n)
         select tenant_id, (occurred_at at time zone 'UTC')::date, type, link_id, market, count(*)::int
           from events where occurred_at < $1 group by 1, 2, 3, 4, 5
         on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), day, type,
                      coalesce(link_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(market, ''))
         do update set n = event_daily_counts.n + excluded.n
         returning 1)
       select count(*)::int as n from rolled`, [cutoff]);
    const d = await q.query(`delete from events where occurred_at < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length, rolled_up: r.rows[0]?.n ?? 0 };
  },
  async audit_general(q, cutoff) {
    const d = await q.query(
      `delete from audit_events where created_at < $1 and not (action like 'privacy.%' or action like 'retention.%' or action in ('site.suspend','site.lift_suspension')) returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async outbox_sent(q, cutoff) {
    const d = await q.query(`delete from outbox where state = 'sent' and sent_at < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async inbox_orphaned(q, cutoff) {
    const d = await q.query(`delete from inbox i where processed_at < $1 and not exists (select 1 from outbox o where o.event_id = i.event_id) returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async preview_tokens(q, cutoff) {
    const d = await q.query(`delete from article_preview_tokens where least(coalesce(revoked_at, expires_at), expires_at) < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async pr_search_jobs(q, cutoff) {
    const d = await q.query(`delete from pr_search_jobs where created_at < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async pr_conversions(q, cutoff) {
    // adjustments and status changes go with their conversion (on delete cascade); FX snapshots by their own time
    const d = await q.query(`delete from pr_conversions where occurred_at < $1 returning 1`, [cutoff]);
    await q.query(`delete from pr_fx_snapshots where observed_at < $1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async pr_provider_usage(q, cutoff) {
    const d = await q.query(`delete from pr_provider_usage where hour < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async copy_ai_usage(q, cutoff) {
    const d = await q.query(`delete from copy_ai_usage where created_at < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async mock_channel_posts(q, cutoff) {
    const d = await q.query(`delete from mock_channel_posts where received_at < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async notifications_read(q, cutoff) {
    const d = await q.query(`delete from notifications where read_at is not null and read_at < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
  async comments_rejected(q, cutoff) {
    const d = await q.query(`delete from article_comments where status = 'rejected' and coalesce(moderated_at, created_at) < $1 returning 1`, [cutoff]);
    return { deleted: d.rows.length };
  },
};

/** Run order: inbox rows become "orphaned" only after their outbox events are purged in the same run. */
const ORDER: RetentionKey[] = ['events_raw', 'outbox_sent', 'inbox_orphaned', 'audit_general', 'preview_tokens', 'comments_rejected', 'notifications_read', 'mock_channel_posts', 'copy_ai_usage', 'pr_search_jobs', 'pr_provider_usage', 'pr_conversions'];

export async function listRetentionPolicies(db: Db): Promise<RetentionPolicy[]> {
  return (await db.query<RetentionPolicy>(`select key, days, min_days, max_days, enabled, description, updated_at from retention_policies order by key`)).rows
    .map((r) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() }));
}

/** Changes a policy within its bounds. Audited. */
export async function updateRetentionPolicy(db: Db, staffId: string, key: string, days: number, enabled: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    const p = (await tx.query<{ min_days: number; max_days: number; days: number; enabled: boolean }>(`select min_days, max_days, days, enabled from retention_policies where key = $1 for update`, [key])).rows[0];
    if (!p) throw new ProblemError('not_found', 'unknown retention policy');
    if (!Number.isInteger(days) || days < p.min_days || days > p.max_days) throw new ProblemError('rule_violation', `保存天數必須介於 ${p.min_days} 到 ${p.max_days} 天`);
    await tx.query(`update retention_policies set days = $2, enabled = $3, updated_by = $4, updated_at = now() where key = $1`, [key, days, enabled, staffId]);
    await tx.query(`insert into audit_events (actor_id, action, resource_ref, result) values ($1,'retention.policy_update',$2,'succeeded')`,
      [staffId, `retention_policies/${key}:${p.days}d${p.enabled ? '' : '(off)'}->${days}d${enabled ? '' : '(off)'}`]);
  });
}

/** Purges everything older than each enabled policy allows. Returns and stores counts only. */
export async function runRetention(db: Db, opts: { trigger: 'cron' | 'manual'; actorId?: string | null; now?: Date } = { trigger: 'cron' }): Promise<RetentionRun> {
  const now = opts.now ?? new Date();
  const policies = (await listRetentionPolicies(db)).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  const results: RetentionRun['results'] = {};
  for (const p of policies) {
    const fn = PURGE[p.key];
    if (!fn) continue; // a policy row without code: leave the data alone
    const cutoff = new Date(now.getTime() - p.days * 86_400_000).toISOString();
    if (!p.enabled) { results[p.key] = { cutoff, deleted: 0, skipped: true }; continue; }
    results[p.key] = { cutoff, ...(await db.transaction((tx) => fn(tx, cutoff))) };
  }
  const run = (await db.query<{ id: string; ran_at: string }>(
    `insert into retention_runs (trigger, actor_id, results) values ($1,$2,$3) returning id, ran_at`, [opts.trigger, opts.actorId ?? null, JSON.stringify(results)])).rows[0]!;
  await db.query(`insert into audit_events (actor_id, action, resource_ref, result) values ($1,'retention.purge',$2,'succeeded')`, [opts.actorId ?? null, `retention_runs/${run.id}`]);
  return { id: run.id, trigger: opts.trigger, ran_at: new Date(run.ran_at).toISOString(), results };
}

export async function listRetentionRuns(db: Db, limit = 10): Promise<RetentionRun[]> {
  return (await db.query<RetentionRun>(`select id, trigger, ran_at, results from retention_runs order by ran_at desc limit $1`, [Math.min(50, Math.max(1, limit))])).rows
    .map((r) => ({ ...r, ran_at: new Date(r.ran_at).toISOString() }));
}

// ── Vault access → audit_events ─────────────────────────────────────────
/** Structural copy of @sr/vault's VaultAccessRecord (core does not depend on the vault package). */
export interface VaultAccessLike { ref: string; action: string; result: 'succeeded' | 'denied' | 'failed'; purpose: string | null; actorId: string | null; at: string }

/**
 * An `onAccess` callback for the Vault that writes every access (never the secret) to audit_events.
 * The Vault calls it synchronously; writes are queued and `flush()` waits for them.
 */
export function vaultAuditRecorder(db: Db): ((r: VaultAccessLike) => void) & { flush(): Promise<void> } {
  const pending = new Set<Promise<unknown>>();
  const record = (r: VaultAccessLike) => {
    const tenant = /^vault:\/\/t\/([0-9a-f-]{36})\//.exec(r.ref)?.[1] ?? null;
    const p = db.query(
      `insert into audit_events (actor_id, tenant_id, action, resource_ref, result, created_at)
       values ($1, (select id from tenants where id = $2::uuid), $3, $4, $5, $6)`,
      [r.actorId, tenant, `vault.${r.action}`, `${r.ref}${r.purpose ? `#${r.purpose}` : ''}`.slice(0, 300), r.result, r.at])
      .catch((e) => console.error('[vault-audit] could not record access:', (e as Error).message));
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };
  return Object.assign(record, { flush: async () => { await Promise.all([...pending]); } });
}

// ── Vault key age (rotation reminder) ───────────────────────────────────
export const VAULT_KEY_MAX_AGE_DAYS = 180;

/** Records the first time a key version was seen (idempotent). Called whenever the app opens the vault. */
export async function recordVaultKeyVersion(db: Db, driver: string, version: number): Promise<void> {
  await db.query(`insert into vault_key_versions (driver, version) values ($1,$2) on conflict do nothing`, [driver, version]);
}

export interface VaultKeyStatus { driver: string; version: number; first_seen_at: string | null; age_days: number | null; rotation_due: boolean; max_age_days: number }

/** Age of the active key version. Unknown first-seen time is reported as unknown, not as fresh. */
export async function vaultKeyStatus(db: Db, active: { driver: string; keyVersion: number }, now = new Date(), maxAgeDays = VAULT_KEY_MAX_AGE_DAYS): Promise<VaultKeyStatus> {
  const r = (await db.query<{ first_seen_at: string }>(`select first_seen_at from vault_key_versions where driver = $1 and version = $2`, [active.driver, active.keyVersion])).rows[0];
  const first = r ? new Date(r.first_seen_at) : null;
  const age = first ? Math.floor((now.getTime() - first.getTime()) / 86_400_000) : null;
  return { driver: active.driver, version: active.keyVersion, first_seen_at: first?.toISOString() ?? null, age_days: age, rotation_due: age !== null && age >= maxAgeDays, max_age_days: maxAgeDays };
}
