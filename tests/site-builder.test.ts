/** SPEC §07 / §28 Page Builder first step: validated blocks, version history + restore, draft preview, platform desk. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCKS, getPublicSite, getSitePreview, listAllSites, listSiteVersions, parseBlocks, publishSite, restoreSiteVersion,
  saveSiteBlocks, saveSiteDraft, suspendSite,
} from '@sr/sites';
import { IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const pub = <T>(db: Db, fn: Parameters<typeof withPublic<T>>[1]) => withPublic(db, fn);
const asB = <T>(db: Db, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, B, fn);
const Q1000 = IDS.product(13), BOOK16 = IDS.product(2), AIR14 = IDS.product(1);

describe('block schema', () => {
  it('accepts the four block types and rejects everything else', () => {
    expect(parseBlocks([{ type: 'about' }, { type: 'picks', limit: 3 }, { type: 'product', product_id: AIR14, note: 'x' }])).toHaveLength(3);
    for (const bad of [
      [], [{ type: 'html', html: '<script>' }], [{ type: 'about', onclick: 'x' }], [{ type: 'picks', limit: 99 }],
      [{ type: 'picks' }, { type: 'picks' }], [{ type: 'product', product_id: 'not-a-uuid' }],
      [{ type: 'product', product_id: AIR14 }, { type: 'product', product_id: AIR14 }],
      Array.from({ length: 13 }, () => ({ type: 'product', product_id: AIR14 })), 'not an array',
    ]) expect(() => parseBlocks(bad), JSON.stringify(bad).slice(0, 60)).toThrow();
  });
  it('the database caps the layout too', async () => {
    const db = await freshDb();
    await expect(db.query(`update sites set blocks = '[]'::jsonb`)).rejects.toThrow(/check constraint/);
    await expect(db.query(`update sites set blocks = '{"type":"about"}'::jsonb`)).rejects.toThrow(/check constraint/);
  });
});

describe('page builder', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('a site without a saved layout uses the default blocks; the public page follows the published order', async () => {
    const s = await pub(db, (q) => getPublicSite(q, 'creator-b'));
    expect(s.blocks).toEqual(DEFAULT_BLOCKS);
    await asB(db, (q) => saveSiteBlocks(q, B, [{ type: 'about', title: '<b>我是誰</b>' }, { type: 'product', product_id: Q1000, note: '通勤用 https://x.example' }, { type: 'picks', limit: 1 }]));
    expect((await pub(db, (q) => getPublicSite(q, 'creator-b'))).blocks).toEqual(DEFAULT_BLOCKS); // draft only
    await asB(db, (q) => publishSite(q, B));
    const live = await pub(db, (q) => getPublicSite(q, 'creator-b'));
    expect(live.blocks).toEqual([{ type: 'about', title: '我是誰' }, { type: 'product', product_id: Q1000, note: '通勤用' }, { type: 'picks', limit: 1 }]);
    expect(live.picks).toHaveLength(1);
    expect(live.articles).toEqual([]); // no articles block → none loaded
    expect(live.products).toHaveLength(1);
    expect(live.products[0]).toMatchObject({ product_id: Q1000, note: '通勤用', link_id: null }); // creator has no link for it
    expect(live.products[0]!.from_price).not.toBeNull();
  });

  it('a product block uses the creator\'s own link when they recommended that product with one', async () => {
    await asB(db, (q) => saveSiteBlocks(q, B, [{ type: 'product', product_id: BOOK16 }]));
    await asB(db, (q) => publishSite(q, B));
    expect((await pub(db, (q) => getPublicSite(q, 'creator-b'))).products[0]!.link_id).toBe(IDS.link(21));
  });

  it('product blocks must point at a published product', async () => {
    await expect(asB(db, (q) => saveSiteBlocks(q, B, [{ type: 'product', product_id: '00000000-0000-4000-8000-000000000000' }]))).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('every publish is kept; an earlier version can be restored into the draft and republished as a new version', async () => {
    await asB(db, (q) => saveSiteDraft(q, B, { title: '第二版站名', tagline: '', about: '', theme: 'gold' }));
    await asB(db, (q) => saveSiteBlocks(q, B, [{ type: 'about' }]));
    await asB(db, (q) => publishSite(q, B));
    let versions = await asB(db, (q) => listSiteVersions(q));
    expect(versions.map((v) => [v.version, v.live])).toEqual([[2, true], [1, false]]);
    const restored = await asB(db, (q) => restoreSiteVersion(q, B, 1));
    expect(restored).toMatchObject({ title: '創作者 B 的選物室（合成）', theme: 'forest', blocks: DEFAULT_BLOCKS, has_unpublished_changes: true });
    expect((await pub(db, (q) => getPublicSite(q, 'creator-b'))).snapshot.title).toBe('第二版站名'); // still v2 until published
    await asB(db, (q) => publishSite(q, B));
    expect((await pub(db, (q) => getPublicSite(q, 'creator-b'))).snapshot).toMatchObject({ title: '創作者 B 的選物室（合成）', version: 3 });
    versions = await asB(db, (q) => listSiteVersions(q));
    expect(versions.map((v) => v.version)).toEqual([3, 2, 1]);
    await expect(asB(db, (q) => restoreSiteVersion(q, B, 99))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('preview shows the draft with the same picks rule, without publishing', async () => {
    await asB(db, (q) => saveSiteDraft(q, B, { title: '預覽中的新站名', tagline: '', about: '', theme: 'slate' }));
    const p = await asB(db, (q) => getSitePreview(q));
    expect(p).toMatchObject({ snapshot: { title: '預覽中的新站名', theme: 'slate' }, version: 2 });
    const live = await pub(db, (q) => getPublicSite(q, 'creator-b'));
    expect(p!.picks.map((x) => [x.product_id, x.link_id])).toEqual(live.picks.map((x) => [x.product_id, x.link_id]));
    expect(live.snapshot.title).not.toBe('預覽中的新站名');
  });

  it('another tenant cannot read this site\'s version history', async () => {
    expect((await withTenant(db, OFF, (q) => q.query(`select * from site_versions`))).rows).toEqual([]);
    expect((await pub(db, (q) => q.query(`select * from site_versions`))).rows).toEqual([]);
  });

  it('platform desk lists every site with its status and reason', async () => {
    await suspendSite(db, IDS.users.official, 'creator-b', '合成測試：未揭露合作');
    const rows = await listAllSites(db);
    expect(rows[0]).toMatchObject({ slug: 'creator-b', status: 'suspended', suspended_reason: '合成測試：未揭露合作', published_version: 1 });
  });
});
