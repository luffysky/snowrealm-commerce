/** SPEC §07 Creator Sites: snapshot publishing, creator's own links only, plain-text UGC, platform suspension, tenant isolation. */
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanText, getOwnSite, getPublicSite, liftSuspension, listPublicSites, publishSite, saveSiteDraft, suspendSite, unpublishSite } from '@sr/sites';
import { IDS, SITE_IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const pub = <T>(db: Db, fn: Parameters<typeof withPublic<T>>[1]) => withPublic(db, fn);

describe('creator sites', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('the seeded site shows the creator\'s reviewed/featured picks with the creator\'s own link, plus their published articles', async () => {
    const s = await pub(db, (q) => getPublicSite(q, 'creator-b'));
    expect(s.snapshot.title).toBe('創作者 B 的選物室（合成）');
    expect(s.version).toBe(1);
    // featured first; the candidate (variant 4) is not shown
    expect(s.picks.map((p) => p.featured)).toEqual([true, false]);
    expect(s.picks.some((p) => p.variant_label === '8GB / 256GB')).toBe(false);
    const withLink = s.picks.find((p) => p.link_id)!;
    expect(withLink.link_id).toBe(IDS.link(21));
    const dest = (await db.query<{ destination: string; tenant_id: string }>(`select destination, tenant_id from affiliate_links where id = $1`, [withLink.link_id])).rows[0]!;
    expect(dest.tenant_id).toBe(IDS.tenants.creatorB);
    expect(dest.destination).toContain('aff=CRB-0001'); // the creator's ID, never ours
    const noLink = s.picks.find((p) => !p.link_id)!;
    expect(noLink.link_offer).toBeNull();
    expect(s.articles.map((a) => a.slug).sort()).toEqual(['editing-laptop-notes', 'student-laptop-picks']);
    expect(JSON.stringify(s)).not.toMatch(/commission|佣金率/);
  });

  it('readers only see the published snapshot, not the draft being edited', async () => {
    await withTenant(db, B, (q) => saveSiteDraft(q, B, { title: '還沒發布的新站名', tagline: '', about: '', theme: 'gold' }));
    expect((await pub(db, (q) => getPublicSite(q, 'creator-b'))).snapshot.title).toBe('創作者 B 的選物室（合成）');
    const own = await withTenant(db, B, (q) => getOwnSite(q));
    expect(own?.has_unpublished_changes).toBe(true);
    await withTenant(db, B, (q) => publishSite(q, B));
    const s = await pub(db, (q) => getPublicSite(q, 'creator-b'));
    expect(s.snapshot).toMatchObject({ title: '還沒發布的新站名', theme: 'gold', version: 2 });
    expect((await db.query<{ action: string }>(`select action from audit_events where action like 'site.%' order by created_at`)).rows.map((r) => r.action))
      .toEqual(['site.save_draft', 'site.publish@v2']);
  });

  it('unpublishing takes the page down at once', async () => {
    await withTenant(db, B, (q) => unpublishSite(q, B));
    await expect(pub(db, (q) => getPublicSite(q, 'creator-b'))).rejects.toMatchObject({ code: 'not_found' });
    expect((await pub(db, (q) => q.query(`select * from public_site_picks('creator-b')`))).rows).toEqual([]);
    expect(await pub(db, (q) => listPublicSites(q))).toEqual([]);
  });

  it('a new site needs a valid, unreserved, unused slug and starts as a draft', async () => {
    await expect(withTenant(db, OFF, (q) => saveSiteDraft(q, OFF, { slug: 'Bad Slug', title: 'x' }))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(withTenant(db, OFF, (q) => saveSiteDraft(q, OFF, { slug: 'admin', title: 'x' }))).rejects.toMatchObject({ code: 'conflict' });
    await expect(withTenant(db, OFF, (q) => saveSiteDraft(q, OFF, { slug: 'creator-b', title: 'x' }))).rejects.toMatchObject({ code: 'conflict' });
    const s = await withTenant(db, OFF, (q) => saveSiteDraft(q, OFF, { slug: 'official-picks', title: '官方選物' }));
    expect(s).toMatchObject({ slug: 'official-picks', status: 'draft', published_version: 0 });
    await expect(pub(db, (q) => getPublicSite(q, 'official-picks'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('creator text is plain text: tags, links, control and bidi characters are removed; limits are enforced', () => {
    expect(cleanText('<script>alert(1)</script>好物 <b>推薦</b>', 60)).toBe('alert(1)好物 推薦');
    expect(cleanText('看這裡 https://evil.example/x 和 www.spam.example', 60)).toBe('看這裡 和');
    expect(cleanText('a‮b\u0000c', 60)).toBe('abc');
    expect(cleanText('第一段\n\n\n\n第二段', 100, true)).toBe('第一段\n\n第二段');
    expect(() => cleanText('x'.repeat(61), 60)).toThrow(/最多 60 字/);
  });

  it('the platform can suspend a site; the owner cannot lift it or publish around it', async () => {
    await suspendSite(db, IDS.users.official, 'creator-b', '合成測試：違反揭露規範');
    await expect(pub(db, (q) => getPublicSite(q, 'creator-b'))).rejects.toMatchObject({ code: 'not_found' });
    await expect(withTenant(db, B, (q) => publishSite(q, B))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(withTenant(db, B, (q) => q.query(`update sites set status = 'published' where tenant_id = $1`, [B.tenantId]))).rejects.toThrow(/suspended by the platform/);
    await expect(withTenant(db, B, (q) => q.query(`update sites set suspended_reason = null`))).rejects.toThrow(/permission denied/);
    await liftSuspension(db, IDS.users.official, 'creator-b');
    expect((await withTenant(db, B, (q) => getOwnSite(q)))?.status).toBe('draft');
    await withTenant(db, B, (q) => publishSite(q, B));
    expect((await pub(db, (q) => getPublicSite(q, 'creator-b'))).slug).toBe('creator-b');
  });

  it('the runtime role cannot suspend a site directly', async () => {
    await expect(withTenant(db, B, (q) => q.query(`update sites set status = 'suspended' where tenant_id = $1`, [B.tenantId]))).rejects.toThrow(/only the platform/);
  });

  it('tenant isolation: another workspace cannot see or edit the draft', async () => {
    await withTenant(db, B, (q) => unpublishSite(q, B));
    expect((await withTenant(db, OFF, (q) => q.query(`select * from sites where id = $1`, [SITE_IDS.creatorB]))).rows).toEqual([]);
    const upd = await withTenant(db, OFF, (q) => q.query(`update sites set title = 'hijack' where id = $1 returning id`, [SITE_IDS.creatorB]));
    expect(upd.rows).toEqual([]);
    expect((await db.query<{ title: string }>(`select title from sites where id = $1`, [SITE_IDS.creatorB])).rows[0]!.title).not.toBe('hijack');
  });

  it('a suspended tenant shows nothing even if the site row is published', async () => {
    await db.query(`update tenants set status = 'suspended' where id = $1`, [B.tenantId]);
    await expect(pub(db, (q) => getPublicSite(q, 'creator-b'))).rejects.toMatchObject({ code: 'not_found' });
    expect((await pub(db, (q) => q.query(`select * from public_site_picks('creator-b')`))).rows).toEqual([]);
  });

  it('anonymous readers cannot read candidate recommendations or links directly', async () => {
    expect((await pub(db, (q) => q.query(`select * from tenant_recommendations`))).rows).toEqual([]);
    expect((await pub(db, (q) => q.query(`select * from affiliate_links`))).rows).toEqual([]);
  });
});
