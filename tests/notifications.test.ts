/** First outbox subscriber: site events → in-app notices for the site's workspace; at most once per event; tenant-isolated. */
import { beforeEach, describe, expect, it } from 'vitest';
import { dispatchOutbox, listNotifications, markNotificationsRead, notificationsConsumer, replayOutboxEvent, runRetention, unreadNotificationCount } from '@sr/core';
import { IDS, withTenant, type Db } from '@sr/db';
import { liftSuspension, reviewSite, runScheduledSitePublishing, saveSiteDraft, scheduleSitePublish, submitSiteForReview, suspendSite } from '@sr/sites';
import { freshDb } from './helpers.ts';

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const STAFF = IDS.users.official;
const run = (db: Db) => dispatchOutbox(db, [notificationsConsumer]);
const notesB = (db: Db) => withTenant(db, B, (q) => listNotifications(q));

describe('notifications', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await db.query(`update outbox set state = 'sent'`); // only events from this test
  });

  it('suspend and lift reach the site\'s workspace with the reason, and nowhere else', async () => {
    await suspendSite(db, STAFF, 'creator-b', '合成測試：未揭露合作');
    await liftSuspension(db, STAFF, 'creator-b');
    expect(await run(db)).toMatchObject({ sent: 2, deliveries: 2 });
    const n = await notesB(db);
    expect(n.map((x) => x.kind)).toEqual(['site.suspension_lifted', 'site.suspended']);
    expect(n[1]!.body).toContain('原因請到品牌站設定查看');
    expect(JSON.stringify(n)).not.toContain('合成測試：未揭露合作'); // reasons are not copied into notices
    expect(n.every((x) => x.link === '/admin/site' && x.read_at === null)).toBe(true);
    expect(await withTenant(db, OFF, (q) => listNotifications(q))).toEqual([]);
    expect(await withTenant(db, B, (q) => unreadNotificationCount(q))).toBe(2);
  });

  it('review decisions notify the submitting workspace', async () => {
    await withTenant(db, OFF, (q) => saveSiteDraft(q, OFF, { slug: 'official-picks', title: '官方選物', tagline: '', about: '', theme: 'gold' }));
    await withTenant(db, OFF, (q) => submitSiteForReview(q, OFF));
    await reviewSite(db, STAFF, 'official-picks', 'reject', '缺少揭露說明（合成）');
    await withTenant(db, OFF, (q) => submitSiteForReview(q, OFF));
    await reviewSite(db, STAFF, 'official-picks', 'approve');
    await run(db);
    const n = await withTenant(db, OFF, (q) => listNotifications(q));
    expect(n.map((x) => x.kind).sort()).toEqual(['site.review_approved', 'site.review_rejected']);
    expect(JSON.stringify(n)).not.toContain('缺少揭露說明');
  });

  it('scheduled publishing: success and dropped schedules both notify', async () => {
    const now = new Date();
    await withTenant(db, B, (q) => saveSiteDraft(q, B, { title: '排程新站名', tagline: '', about: '', theme: 'forest' }));
    await withTenant(db, B, (q) => scheduleSitePublish(q, B, new Date(now.getTime() + 3600_000), now));
    await runScheduledSitePublishing(db, new Date(now.getTime() + 3700_000));
    await withTenant(db, B, (q) => saveSiteDraft(q, B, { title: '再改一次', tagline: '', about: '', theme: 'forest' }));
    await withTenant(db, B, (q) => scheduleSitePublish(q, B, new Date(now.getTime() + 3600_000), now));
    await withTenant(db, B, (q) => saveSiteDraft(q, B, { title: '排程後又改', tagline: '', about: '', theme: 'forest' }));
    await runScheduledSitePublishing(db, new Date(now.getTime() + 3700_000));
    await run(db);
    const n = await notesB(db);
    expect(n.map((x) => x.kind).sort()).toEqual(['site.schedule_dropped', 'site.scheduled_published']);
    expect(n.find((x) => x.kind === 'site.scheduled_published')!.link).toBe('/c/creator-b');
    expect(n.find((x) => x.kind === 'site.schedule_dropped')!.body).toContain('排程已取消');
  });

  it('a replayed event never notifies twice', async () => {
    await suspendSite(db, STAFF, 'creator-b', '合成測試：暫停一次');
    await run(db);
    const ev = (await db.query<{ event_id: string }>(`select event_id from outbox where type = 'site.suspended.v1'`)).rows[0]!;
    await replayOutboxEvent(db, STAFF, ev.event_id, { expectedVersion: 1 });
    await run(db);
    await db.query(`delete from inbox`); // even without the inbox, the unique event_id holds
    await replayOutboxEvent(db, STAFF, ev.event_id, { expectedVersion: 1 });
    await run(db);
    expect((await notesB(db)).length).toBe(1);
  });

  it('events carry IDs only; notices are marked read per workspace and read ones are purged by retention', async () => {
    await suspendSite(db, STAFF, 'creator-b', '合成測試：原因文字');
    const payload = (await db.query<{ payload: Record<string, unknown> }>(`select payload from outbox where type = 'site.suspended.v1'`)).rows[0]!.payload;
    expect(Object.keys(payload)).toEqual(['site_id']);
    await run(db);
    const [n] = await notesB(db);
    expect(await withTenant(db, OFF, (q) => markNotificationsRead(q, n!.id))).toBe(0); // other workspace: no effect
    expect(await withTenant(db, B, (q) => markNotificationsRead(q, n!.id))).toBe(1);
    expect(await withTenant(db, B, (q) => unreadNotificationCount(q))).toBe(0);
    await db.query(`update notifications set read_at = now() - interval '100 days'`);
    const r = await runRetention(db, { trigger: 'manual' });
    expect(r.results.notifications_read?.deleted).toBe(1);
    expect(await notesB(db)).toEqual([]);
  });

  it('the runtime role cannot create or rewrite notices', async () => {
    await expect(withTenant(db, B, (q) => q.query(`insert into notifications (tenant_id, event_id, kind, title) values ($1, gen_random_uuid(), 'x.y', 'fake')`, [B.tenantId])))
      .rejects.toThrow(/permission denied/);
    await suspendSite(db, STAFF, 'creator-b', '合成測試：暫停');
    await run(db);
    await expect(withTenant(db, B, (q) => q.query(`update notifications set title = 'changed'`))).rejects.toThrow(/permission denied/);
  });
});
