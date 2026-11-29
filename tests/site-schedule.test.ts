/** Page Builder follow-up: scheduled site publishing bound to the scheduled draft; vault key rotation reminder. */
import { beforeEach, describe, expect, it } from 'vitest';
import { recordVaultKeyVersion, vaultKeyStatus } from '@sr/core';
import { IDS, withPublic, withTenant, type Db } from '@sr/db';
import { cancelSiteSchedule, getOwnSite, getPublicSite, publishSite, runScheduledSitePublishing, saveSiteDraft, scheduleSitePublish, submitSiteForReview, suspendSite } from '@sr/sites';
import { freshDb } from './helpers.ts';

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const NOW = new Date('2026-11-29T00:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
const asB = <T>(db: Db, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, B, fn);
const liveTitle = async (db: Db) => (await withPublic(db, (q) => getPublicSite(q, 'creator-b'))).snapshot.title;

describe('scheduled site publishing', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await asB(db, (q) => saveSiteDraft(q, B, { title: '排程的新站名', tagline: '', about: '', theme: 'forest' }));
  });

  it('publishes the scheduled draft when it comes due, not before', async () => {
    const s = await asB(db, (q) => scheduleSitePublish(q, B, later(60), NOW));
    expect(s.scheduled_publish_at).toBe(later(60).toISOString());
    expect(await runScheduledSitePublishing(db, later(30))).toEqual({ published: [], dropped: [] });
    expect(await liveTitle(db)).toBe('創作者 B 的選物室（合成）');
    expect(await runScheduledSitePublishing(db, later(61))).toEqual({ published: ['creator-b'], dropped: [] });
    expect(await liveTitle(db)).toBe('排程的新站名');
    expect((await asB(db, (q) => getOwnSite(q)))).toMatchObject({ scheduled_publish_at: null, published_version: 2 });
    const a = (await db.query<{ action: string }>(`select action from audit_events where action like 'site.scheduled_publish%'`)).rows;
    expect(a).toEqual([{ action: 'site.scheduled_publish@v2' }]);
    expect(await runScheduledSitePublishing(db, later(120))).toEqual({ published: [], dropped: [] }); // runs once
  });

  it('editing the draft after scheduling drops the schedule instead of publishing unscheduled content', async () => {
    await asB(db, (q) => scheduleSitePublish(q, B, later(60), NOW));
    await asB(db, (q) => saveSiteDraft(q, B, { title: '排程後又改了', tagline: '', about: '', theme: 'forest' }));
    expect((await asB(db, (q) => getOwnSite(q)))!.schedule_stale).toBe(true);
    const r = await runScheduledSitePublishing(db, later(61));
    expect(r.published).toEqual([]);
    expect(r.dropped[0]).toMatchObject({ slug: 'creator-b', reason: expect.stringContaining('排程後內容有修改') });
    expect(await liveTitle(db)).toBe('創作者 B 的選物室（合成）');
    expect(await asB(db, (q) => getOwnSite(q))).toMatchObject({ scheduled_publish_at: null, schedule_note: expect.stringContaining('排程後內容有修改') });
  });

  it('a site suspended after scheduling is not published', async () => {
    await asB(db, (q) => scheduleSitePublish(q, B, later(60), NOW));
    await suspendSite(db, IDS.users.official, 'creator-b', '合成測試：暫停');
    const r = await runScheduledSitePublishing(db, later(61));
    expect(r.dropped[0]?.reason).toBe('站點已被平台暫停');
    await expect(withPublic(db, (q) => getPublicSite(q, 'creator-b'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('only a site that may publish now can be scheduled, within the time window', async () => {
    await expect(asB(db, (q) => scheduleSitePublish(q, B, later(1), NOW))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(asB(db, (q) => scheduleSitePublish(q, B, later(91 * 24 * 60), NOW))).rejects.toMatchObject({ code: 'bad_request' });
    await withTenant(db, OFF, (q) => saveSiteDraft(q, OFF, { slug: 'official-picks', title: '官方選物', tagline: '', about: '', theme: 'gold' }));
    await expect(withTenant(db, OFF, (q) => scheduleSitePublish(q, OFF, later(60), NOW))).rejects.toMatchObject({ code: 'rule_violation' }); // not reviewed
    await withTenant(db, OFF, (q) => submitSiteForReview(q, OFF));
    await expect(withTenant(db, OFF, (q) => scheduleSitePublish(q, OFF, later(60), NOW))).rejects.toMatchObject({ code: 'rule_violation' }); // still pending
  });

  it('a manual publish or cancel clears the schedule', async () => {
    await asB(db, (q) => scheduleSitePublish(q, B, later(60), NOW));
    await asB(db, (q) => cancelSiteSchedule(q, B));
    expect((await asB(db, (q) => getOwnSite(q)))!.scheduled_publish_at).toBeNull();
    await asB(db, (q) => scheduleSitePublish(q, B, later(60), NOW));
    await asB(db, (q) => publishSite(q, B));
    expect((await asB(db, (q) => getOwnSite(q)))!.scheduled_publish_at).toBeNull();
    await expect(asB(db, (q) => scheduleSitePublish(q, B, later(60), NOW))).rejects.toMatchObject({ code: 'conflict' }); // nothing new to publish
  });

  it('the DB keeps time and hash together, and the runtime role cannot touch another tenant\'s schedule', async () => {
    await expect(asB(db, (q) => q.query(`update sites set scheduled_publish_at = now() where tenant_id = $1`, [B.tenantId]))).rejects.toThrow(/sites_schedule_pair/);
    const r = await withTenant(db, OFF, (q) => q.query(`update sites set scheduled_publish_at = now(), scheduled_hash = repeat('a', 64) where slug = 'creator-b' returning id`));
    expect(r.rows).toEqual([]);
  });
});

describe('vault key rotation reminder', () => {
  it('reports the age of the active key version and flags rotation after 180 days; unknown stays unknown', async () => {
    const db = await freshDb();
    expect(await vaultKeyStatus(db, { driver: 'local', keyVersion: 1 }, NOW)).toMatchObject({ first_seen_at: null, age_days: null, rotation_due: false });
    await recordVaultKeyVersion(db, 'local', 1);
    await recordVaultKeyVersion(db, 'local', 1); // idempotent
    await db.query(`update vault_key_versions set first_seen_at = $1 where version = 1`, [new Date(NOW.getTime() - 200 * 86_400_000).toISOString()]);
    expect(await vaultKeyStatus(db, { driver: 'local', keyVersion: 1 }, NOW)).toMatchObject({ age_days: 200, rotation_due: true });
    await recordVaultKeyVersion(db, 'local', 2);
    expect((await vaultKeyStatus(db, { driver: 'local', keyVersion: 2 }, new Date())).rotation_due).toBe(false);
  });
});
