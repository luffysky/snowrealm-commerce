/** Drag-and-drop reorder: only a permutation of what the server rendered is accepted. */
import { beforeEach, describe, expect, it } from 'vitest';
import { getCourse, reorderLessons } from '@sr/academy';
import { ACADEMY_IDS, IDS, withPublic, withTenant, type Db } from '@sr/db';
import { getOwnSite, reorderSiteBlocks, saveSiteBlocks } from '@sr/sites';
import { freshDb } from './helpers.ts';

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const L = ACADEMY_IDS.lesson;

describe('reorder site blocks', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('applies a permutation of the current layout', async () => {
    const s = await withTenant(db, B, (q) => getOwnSite(q));
    const r = await withTenant(db, B, (q) => reorderSiteBlocks(q, B, [2, 0, 1], s!.draft_hash));
    expect(r.blocks.map((b) => b.type)).toEqual(['about', 'picks', 'articles']);
  });

  it('refuses anything that is not exactly a permutation', async () => {
    const h = (await withTenant(db, B, (q) => getOwnSite(q)))!.draft_hash;
    for (const bad of [[0, 1], [0, 1, 1], [0, 1, 3], [0, 1, 2, 3], ['0', 1, 2], 'x', null]) {
      await expect(withTenant(db, B, (q) => reorderSiteBlocks(q, B, bad, h)), JSON.stringify(bad)).rejects.toMatchObject({ code: 'bad_request' });
    }
  });

  it('refuses a stale editor (the layout changed since the page was rendered)', async () => {
    const h = (await withTenant(db, B, (q) => getOwnSite(q)))!.draft_hash;
    await withTenant(db, B, (q) => saveSiteBlocks(q, B, [{ type: 'about' }, { type: 'picks' }, { type: 'articles' }]));
    await expect(withTenant(db, B, (q) => reorderSiteBlocks(q, B, [2, 1, 0], h))).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('reorder lessons', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('applies the full new order (official workspace only)', async () => {
    await withTenant(db, OFF, (q) => reorderLessons(q, OFF, ACADEMY_IDS.course, [L(3), L(1), L(4), L(2)]));
    expect((await withPublic(db, (q) => getCourse(q, 'creator-starter'))).lessons.map((l) => l.slug))
      .toEqual(['brand-site-first-publish', 'creator-affiliate-basics', 'disclosure-rules']); // the draft lesson stays hidden
    await expect(withTenant(db, B, (q) => reorderLessons(q, B, ACADEMY_IDS.course, [L(1), L(2), L(3), L(4)]))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('refuses a different set of lessons', async () => {
    for (const bad of [[L(1), L(2), L(3)], [L(1), L(2), L(3), L(3)], [L(1), L(2), L(3), IDS.article(1)], 'x']) {
      await expect(withTenant(db, OFF, (q) => reorderLessons(q, OFF, ACADEMY_IDS.course, bad))).rejects.toMatchObject({ code: 'bad_request' });
    }
  });
});
