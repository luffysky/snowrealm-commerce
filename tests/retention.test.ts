/** SPEC §19 data retention: bounded policies, raw events rolled up before purge, protected records never purged. */
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { affiliateSummary } from '@sr/analytics';
import { listRetentionPolicies, listRetentionRuns, runRetention, updateRetentionPolicy, vaultAuditRecorder } from '@sr/core';
import { IDS, withTenant, type Db } from '@sr/db';
import { LocalVault, SecretValue } from '@sr/vault';
import { freshDb } from './helpers.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-11-29T00:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const count = async (db: Db, sql: string, params: unknown[] = []) => Number((await db.query<{ n: number }>(sql, params)).rows[0]!.n);

async function click(db: Db, when: string, link = IDS.link(1)) {
  await db.query(`insert into events (event_id, tenant_id, type, occurred_at, market, session_pseudonym, link_id, placement) values ($1,$2,'outbound.click.v1',$3,'TW','sess-x',$4,'test')`,
    [randomUUID(), IDS.tenants.official, when, link]);
}

describe('retention', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await db.query(`delete from events`); // start from a known state
  });

  it('ships the SPEC defaults with bounds', async () => {
    const p = Object.fromEntries((await listRetentionPolicies(db)).map((x) => [x.key, [x.days, x.min_days, x.max_days, x.enabled]]));
    expect(p).toEqual({
      events_raw: [90, 30, 400, true], audit_general: [180, 90, 730, true], outbox_sent: [30, 7, 365, true],
      inbox_orphaned: [30, 7, 365, true], preview_tokens: [7, 1, 90, true], comments_rejected: [90, 30, 365, true], notifications_read: [90, 30, 365, true], mock_channel_posts: [30, 7, 365, true], copy_ai_usage: [400, 365, 730, true], pr_search_jobs: [90, 30, 365, true], pr_provider_usage: [30, 7, 365, true], pr_conversions: [1095, 365, 3650, true],
    });
  });

  it('raw events older than 90 days are rolled up then deleted; affiliate click totals do not change', async () => {
    await click(db, ago(200)); await click(db, ago(200)); await click(db, ago(120)); await click(db, ago(10));
    const before = await withTenant(db, A, (q) => affiliateSummary(q));
    expect(before.clicks).toBe(4);
    const run = await runRetention(db, { trigger: 'manual', actorId: IDS.users.official, now: NOW });
    expect(run.results.events_raw).toMatchObject({ deleted: 3, rolled_up: 2 });
    expect(await count(db, `select count(*)::int as n from events`)).toBe(1);
    expect(await count(db, `select coalesce(sum(n),0)::int as n from event_daily_counts`)).toBe(3);
    // rollups carry no session pseudonym or placement
    const cols = (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'event_daily_counts'`)).rows.map((r) => r.column_name);
    expect(cols).not.toContain('session_pseudonym');
    expect(cols).not.toContain('placement');
    const after = await withTenant(db, A, (q) => affiliateSummary(q));
    expect(after.clicks).toBe(4);
    expect(after.by_link.find((l) => l.link_id === IDS.link(1))?.clicks).toBe(before.by_link.find((l) => l.link_id === IDS.link(1))?.clicks);
    // running again adds nothing and double-counts nothing
    await runRetention(db, { trigger: 'manual', now: NOW });
    expect((await withTenant(db, A, (q) => affiliateSummary(q))).clicks).toBe(4);
  });

  it('a second purge of the same day adds to the existing rollup instead of duplicating it', async () => {
    await click(db, '2026-05-01T01:00:00Z');
    await runRetention(db, { trigger: 'manual', now: NOW });
    await click(db, '2026-05-01T05:00:00Z'); // a late-arriving old event
    await runRetention(db, { trigger: 'manual', now: NOW });
    expect((await db.query<{ n: number }>(`select n from event_daily_counts where day = '2026-05-01'`)).rows).toEqual([{ n: 2 }]);
  });

  it('rollups stay tenant-isolated', async () => {
    await click(db, ago(200));
    await runRetention(db, { trigger: 'manual', now: NOW });
    const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
    expect((await withTenant(db, B, (q) => q.query(`select * from event_daily_counts`))).rows).toEqual([]);
  });

  it('old general audit rows go; privacy, governance and retention records stay', async () => {
    for (const action of ['affiliate.import', 'site.save_draft', 'privacy.delete', 'site.suspend', 'retention.purge']) {
      await db.query(`insert into audit_events (action, resource_ref, result, created_at) values ($1,'x','succeeded',$2)`, [action, ago(400)]);
    }
    await db.query(`insert into audit_events (action, resource_ref, result, created_at) values ('affiliate.import','recent','succeeded',$1)`, [ago(5)]);
    await runRetention(db, { trigger: 'manual', now: NOW });
    const left = (await db.query<{ action: string }>(`select action from audit_events where created_at < $1 order by action`, [ago(300)])).rows.map((r) => r.action);
    expect(left).toEqual(['privacy.delete', 'retention.purge', 'site.suspend']);
    expect(await count(db, `select count(*)::int as n from audit_events where resource_ref = 'recent'`)).toBe(1);
  });

  it('only sent outbox events are purged; pending and dead stay; orphaned inbox rows follow', async () => {
    await db.query(`delete from outbox`);
    const ids = { sentOld: randomUUID(), sentNew: randomUUID(), dead: randomUUID(), pending: randomUUID() };
    for (const [k, id] of Object.entries(ids)) {
      const state = k.startsWith('sent') ? 'sent' : k;
      await db.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload, state, sent_at, created_at) values ($1,$2,$3,'content.published.v1',1,'{}',$4,$5,$6)`,
        [id, IDS.tenants.official, randomUUID(), state, state === 'sent' ? (k === 'sentOld' ? ago(60) : ago(2)) : null, ago(90)]);
      await db.query(`insert into inbox (consumer, event_id, processed_at) values ('studio',$1,$2)`, [id, ago(60)]);
    }
    const r = await runRetention(db, { trigger: 'manual', now: NOW });
    expect(r.results.outbox_sent?.deleted).toBe(1);
    expect((await db.query<{ event_id: string }>(`select event_id from outbox order by event_id`)).rows.map((x) => x.event_id).sort()).toEqual([ids.sentNew, ids.dead, ids.pending].sort());
    expect(r.results.inbox_orphaned?.deleted).toBe(1);
    expect(await count(db, `select count(*)::int as n from inbox where event_id = $1`, [ids.sentOld])).toBe(0);
  });

  it('expired preview tokens and old rejected comments are removed; approved comments stay', async () => {
    const art = IDS.article(1);
    await db.query(`insert into article_preview_tokens (tenant_id, article_id, token_hash, expires_at, created_at, created_by) values ($1,$2,$3,$4,$5,$6)`,
      [IDS.tenants.official, art, randomBytes(32).toString('hex'), ago(30), ago(32), IDS.users.official]);
    for (const [status, when] of [['rejected', ago(200)], ['approved', ago(200)], ['rejected', ago(10)]] as const) {
      await db.query(`insert into article_comments (tenant_id, article_id, author_name, body, status, submitter_hash, created_at, moderated_at) values ($1,$2,'讀者','合成留言內容',$3,'h',$4,$4)`,
        [IDS.tenants.official, art, status, when]);
    }
    const r = await runRetention(db, { trigger: 'manual', now: NOW });
    expect(r.results.preview_tokens?.deleted).toBe(1);
    expect(r.results.comments_rejected?.deleted).toBe(1);
    expect(await count(db, `select count(*)::int as n from article_comments where body = '合成留言內容' and status = 'approved'`)).toBe(1);
  });

  it('never touches the deletion ledger, consent records or privacy requests', async () => {
    const tables = ['deletion_ledger', 'consent_records', 'privacy_requests'];
    const before = await Promise.all(tables.map((t) => count(db, `select count(*)::int as n from ${t}`)));
    await runRetention(db, { trigger: 'manual', now: new Date('2040-01-01T00:00:00Z') });
    expect(await Promise.all(tables.map((t) => count(db, `select count(*)::int as n from ${t}`)))).toEqual(before);
  });

  it('policies change only within bounds, are audited, and a disabled policy is skipped', async () => {
    await expect(updateRetentionPolicy(db, IDS.users.official, 'audit_general', 30, true)).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(updateRetentionPolicy(db, IDS.users.official, 'nope', 30, true)).rejects.toMatchObject({ code: 'not_found' });
    await expect(db.query(`update retention_policies set days = 1 where key = 'audit_general'`)).rejects.toThrow(/check constraint/);
    await updateRetentionPolicy(db, IDS.users.official, 'events_raw', 120, false);
    await click(db, ago(200));
    const r = await runRetention(db, { trigger: 'manual', now: NOW });
    expect(r.results.events_raw).toMatchObject({ skipped: true, deleted: 0 });
    expect(await count(db, `select count(*)::int as n from events`)).toBe(1);
    expect((await db.query<{ resource_ref: string }>(`select resource_ref from audit_events where action = 'retention.policy_update'`)).rows[0]!.resource_ref).toBe('retention_policies/events_raw:90d->120d(off)');
  });

  it('each run is recorded (counts only) and audited', async () => {
    const r = await runRetention(db, { trigger: 'cron', now: NOW });
    const runs = await listRetentionRuns(db);
    expect(runs[0]).toMatchObject({ id: r.id, trigger: 'cron' });
    expect(await count(db, `select count(*)::int as n from audit_events where action = 'retention.purge' and resource_ref = $1`, [`retention_runs/${r.id}`])).toBe(1);
  });

  it('the runtime role cannot read policies or runs', async () => {
    await expect(withTenant(db, A, (q) => q.query(`select * from retention_policies`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(db, A, (q) => q.query(`select * from retention_runs`))).rejects.toThrow(/permission denied/);
  });
});

describe('vault access audit', () => {
  it('every vault access lands in audit_events with the reference, never the secret', async () => {
    const db = await freshDb();
    const rec = vaultAuditRecorder(db);
    const v = new LocalVault({ keyring: new Map([[1, randomBytes(32)]]), onAccess: rec });
    const ref = `vault://t/${IDS.tenants.official}/affiliate/acct`;
    const secret = 'synthetic-secret-' + 'xyz123';
    await v.put(ref, new SecretValue(secret), { tenantId: IDS.tenants.official, purpose: 'test.write', actorId: IDS.users.official });
    await v.resolve(ref, { tenantId: IDS.tenants.official, purpose: 'test.read' });
    await v.resolve(ref, { tenantId: IDS.tenants.creatorB, purpose: 'test.read' }).catch(() => undefined);
    await rec.flush();
    const rows = (await db.query<{ action: string; result: string; tenant_id: string | null; resource_ref: string }>(
      `select action, result, tenant_id, resource_ref from audit_events where action like 'vault.%' order by created_at, action`)).rows;
    expect(rows.map((r) => `${r.action}:${r.result}`)).toEqual(['vault.put:succeeded', 'vault.resolve:succeeded', 'vault.resolve:denied']);
    expect(rows.every((r) => r.tenant_id === IDS.tenants.official && r.resource_ref.startsWith(ref))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(secret);
  });
});
