/** SPEC §07 site flow draft → verified → published: first publication needs platform approval bound to the submitted content. */
import { beforeEach, describe, expect, it } from 'vitest';
import { getOwnSite, getPublicSite, listAllSites, publishSite, reviewSite, saveSiteBlocks, saveSiteDraft, submitSiteForReview } from '@sr/sites';
import { IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const STAFF = IDS.users.official;
const asOff = <T>(db: Db, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, OFF, fn);

describe('site review', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await asOff(db, (q) => saveSiteDraft(q, OFF, { slug: 'official-picks', title: '官方選物', tagline: '合成示範', about: '', theme: 'gold' }));
  });

  it('a new site cannot be published before review; the DB refuses it too', async () => {
    const s = await asOff(db, (q) => getOwnSite(q));
    expect(s).toMatchObject({ review_state: 'none', can_publish: false, publish_blocker: '第一次公開前需要送審' });
    await expect(asOff(db, (q) => publishSite(q, OFF))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(asOff(db, (q) => q.query(`update sites set status = 'published', published = '{}'::jsonb, published_version = 1 where tenant_id = $1`, [OFF.tenantId])))
      .rejects.toThrow(/not been verified/);
  });

  it('submit → approve → publish', async () => {
    const sub = await asOff(db, (q) => submitSiteForReview(q, OFF));
    expect(sub).toMatchObject({ review_state: 'pending', publish_blocker: '已送審，等待平台審核' });
    const desk = (await listAllSites(db)).find((x) => x.slug === 'official-picks')!;
    expect(desk).toMatchObject({ review_state: 'pending', verified: false, draft: { title: '官方選物', changed_since_submit: false } });
    await reviewSite(db, STAFF, 'official-picks', 'approve');
    expect(await asOff(db, (q) => getOwnSite(q))).toMatchObject({ review_state: 'approved', can_publish: true });
    await asOff(db, (q) => publishSite(q, OFF));
    expect((await withPublic(db, (q) => getPublicSite(q, 'official-picks'))).snapshot.title).toBe('官方選物');
    const actions = (await db.query<{ action: string }>(`select action from audit_events where action like 'site.%' order by created_at`)).rows.map((r) => r.action);
    expect(actions).toEqual(['site.save_draft', 'site.submit_review', 'site.review_approve', 'site.publish@v1']);
  });

  it('approval is bound to the submitted content: changes before approval block it, changes after approval need a new review', async () => {
    await asOff(db, (q) => submitSiteForReview(q, OFF));
    await asOff(db, (q) => saveSiteDraft(q, OFF, { title: '偷偷改過的站名', tagline: '', about: '', theme: 'gold' }));
    expect((await listAllSites(db)).find((x) => x.slug === 'official-picks')!.draft?.changed_since_submit).toBe(true);
    await expect(reviewSite(db, STAFF, 'official-picks', 'approve')).rejects.toMatchObject({ code: 'conflict' });

    await asOff(db, (q) => submitSiteForReview(q, OFF));
    await reviewSite(db, STAFF, 'official-picks', 'approve');
    await asOff(db, (q) => saveSiteBlocks(q, OFF, [{ type: 'about' }])); // edit after approval, before first publish
    const s = await asOff(db, (q) => getOwnSite(q));
    expect(s).toMatchObject({ can_publish: false, publish_blocker: '審核通過後內容有修改，請重新送審' });
    await expect(asOff(db, (q) => publishSite(q, OFF))).rejects.toMatchObject({ code: 'rule_violation' });
    await asOff(db, (q) => submitSiteForReview(q, OFF));
    await reviewSite(db, STAFF, 'official-picks', 'approve');
    await asOff(db, (q) => publishSite(q, OFF));
    expect((await withPublic(db, (q) => getPublicSite(q, 'official-picks'))).blocks).toEqual([{ type: 'about' }]);
  });

  it('once verified and published, later updates publish without another review', async () => {
    await asOff(db, (q) => submitSiteForReview(q, OFF));
    await reviewSite(db, STAFF, 'official-picks', 'approve');
    await asOff(db, (q) => publishSite(q, OFF));
    await asOff(db, (q) => saveSiteDraft(q, OFF, { title: '官方選物 第二版', tagline: '', about: '', theme: 'gold' }));
    await asOff(db, (q) => publishSite(q, OFF));
    expect((await withPublic(db, (q) => getPublicSite(q, 'official-picks'))).snapshot).toMatchObject({ title: '官方選物 第二版', version: 2 });
    await expect(asOff(db, (q) => submitSiteForReview(q, OFF))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('rejection needs a reason the creator sees; the creator can fix and resubmit', async () => {
    await asOff(db, (q) => submitSiteForReview(q, OFF));
    await expect(reviewSite(db, STAFF, 'official-picks', 'reject', '')).rejects.toMatchObject({ code: 'bad_request' });
    await reviewSite(db, STAFF, 'official-picks', 'reject', '缺少合作揭露說明（合成）');
    expect(await asOff(db, (q) => getOwnSite(q))).toMatchObject({ review_state: 'rejected', review_note: '缺少合作揭露說明（合成）', can_publish: false });
    await asOff(db, (q) => submitSiteForReview(q, OFF));
    expect((await asOff(db, (q) => getOwnSite(q)))!.review_state).toBe('pending');
  });

  it('the creator cannot approve their own site, and there is nothing to review without a submission', async () => {
    await asOff(db, (q) => submitSiteForReview(q, OFF));
    await expect(asOff(db, (q) => q.query(`update sites set review_state = 'approved' where tenant_id = $1`, [OFF.tenantId]))).rejects.toThrow(/only the platform reviews/);
    await expect(asOff(db, (q) => q.query(`update sites set verified_at = now() where tenant_id = $1`, [OFF.tenantId]))).rejects.toThrow(/permission denied/);
    await expect(reviewSite(db, STAFF, 'creator-b', 'approve')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('sites published before review existed stay verified and keep publishing', async () => {
    const b = await withTenant(db, B, (q) => getOwnSite(q));
    expect(b).toMatchObject({ review_state: 'approved', can_publish: true });
    await withTenant(db, B, (q) => saveSiteDraft(q, B, { title: '創作者 B 新站名', tagline: '', about: '', theme: 'forest' }));
    await withTenant(db, B, (q) => publishSite(q, B));
    expect((await withPublic(db, (q) => getPublicSite(q, 'creator-b'))).snapshot.title).toBe('創作者 B 新站名');
  });
});
