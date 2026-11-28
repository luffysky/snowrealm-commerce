/**
 * Content module — AC-04 / QA-03:
 * workflow states, approval bound to content hash, drafts private, suspension stops public reads
 * and scheduling, publishing ≠ official recommendation, block bodies can't carry HTML.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowedActions, Blocks, blocksToDraftText, contentHash, createArticle, decideOfficialFeature, getPublicArticle,
  listJournal, nominateForOfficial, parseDraftText, runScheduledPublishing, saveVersion, transition,
} from '@sr/content';
import { ARTICLES, IDS, seedContentHash, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const ALL = new Set(['content:edit', 'content:publish']);
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: ALL };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: ALL };
const EDITOR_ONLY = { ...A, permissions: new Set(['content:edit']) };
const body = (t: string) => [{ type: 'p' as const, text: t }];

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('blocks', () => {
  it('authoring syntax round-trips', () => {
    const text = `## 標題\n\n第一段\n\n- 一\n- 二\n\n> 小提醒\n\n[[product:${IDS.product(1)}|備註]]`;
    const blocks = parseDraftText(text);
    expect(blocks.map((b) => b.type)).toEqual(['h2', 'p', 'list', 'tip', 'product']);
    expect(parseDraftText(blocksToDraftText(blocks))).toEqual(blocks);
  });
  it('rejects unknown block types such as raw HTML', () => {
    expect(Blocks.safeParse([{ type: 'html', html: '<script>alert(1)</script>' }]).success).toBe(false);
  });
  it('seed hashes match the module algorithm', () => {
    for (const a of ARTICLES) expect(seedContentHash(a)).toBe(contentHash(a as never));
  });
});

describe('public reads', () => {
  it('official journal = official published + featured creator articles only', async () => {
    const j = await withPublic(db, (q) => listJournal(q, { officialSlug: 'snowrealm-official' }));
    const slugs = j.map((a) => a.slug);
    expect(slugs).toContain('laptop-buying-guide-2026');
    expect(slugs).toContain('editing-laptop-notes');            // creator, featured
    expect(slugs).not.toContain('student-laptop-picks');        // creator, published but not featured
    expect(slugs).not.toContain('desk-setup-upgrade');          // draft
    expect(j.find((a) => a.slug === 'editing-laptop-notes')!.tenant_slug).toBe('creator-b'); // original author kept
  });
  it('a published creator article is readable on its own site but drafts are not', async () => {
    const a = await withPublic(db, (q) => getPublicArticle(q, 'creator-b', 'student-laptop-picks'));
    expect(a.blocks.length).toBeGreaterThan(0);
    await expect(withPublic(db, (q) => getPublicArticle(q, 'snowrealm-official', 'desk-setup-upgrade'))).rejects.toMatchObject({ code: 'not_found' });
  });
  it('anonymous cannot see draft rows at all (RLS)', async () => {
    const n = await withPublic(db, async (q) => (await q.query<{ n: number }>(`select count(*)::int as n from articles where published_version is null`)).rows[0]!.n);
    expect(n).toBe(0);
  });
  it('tenant B cannot read or edit tenant A drafts', async () => {
    const n = await withTenant(db, B, async (q) => (await q.query<{ n: number }>(`select count(*)::int as n from articles where id = $1`, [IDS.article(4)])).rows[0]!.n);
    expect(n).toBe(0);
    await expect(withTenant(db, B, (q) => saveVersion(q, B, IDS.article(4), { title: 'x x', excerpt: '', blocks: body('hijack'), base_version: 1 })))
      .rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('workflow', () => {
  let id = '';
  it('create → submit → approve → publish', async () => {
    id = (await withTenant(db, A, (q) => createArticle(q, A, { slug: 'flow-test', title: '流程測試', excerpt: '', blocks: body('v1') }))).id;
    await withTenant(db, A, (q) => transition(q, A, id, 'submit', { version: 1 }));
    await withTenant(db, A, (q) => transition(q, A, id, 'approve', { version: 1 }));
    expect((await withTenant(db, A, (q) => transition(q, A, id, 'publish', { version: 1 }))).status).toBe('published');
    const pub = await withPublic(db, (q) => getPublicArticle(q, 'snowrealm-official', 'flow-test'));
    expect(pub.blocks).toEqual(body('v1'));
  });

  it('illegal transitions and missing permissions are refused', async () => {
    await expect(withTenant(db, A, (q) => transition(q, A, id, 'approve', { version: 1 }))).rejects.toMatchObject({ code: 'rule_violation' });
    const d = await withTenant(db, A, (q) => createArticle(q, A, { slug: 'perm-test', title: '權限測試', excerpt: '', blocks: body('x') }));
    await withTenant(db, A, (q) => transition(q, EDITOR_ONLY, d.id, 'submit', { version: 1 }));
    await expect(withTenant(db, A, (q) => transition(q, EDITOR_ONLY, d.id, 'approve', { version: 1 }))).rejects.toMatchObject({ code: 'forbidden' });
    expect(allowedActions('review', EDITOR_ONLY.permissions)).toEqual([]);
  });

  it('revising a published article keeps the old version public until the new one is approved and published', async () => {
    await withTenant(db, A, (q) => saveVersion(q, A, id, { title: '流程測試', excerpt: '', blocks: body('v2'), base_version: 1 }));
    expect((await withPublic(db, (q) => getPublicArticle(q, 'snowrealm-official', 'flow-test'))).blocks).toEqual(body('v1'));
    await withTenant(db, A, (q) => transition(q, A, id, 'submit', { version: 2 }));
    await withTenant(db, A, (q) => transition(q, A, id, 'approve', { version: 2 }));
    await withTenant(db, A, (q) => transition(q, A, id, 'publish', { version: 2 }));
    expect((await withPublic(db, (q) => getPublicArticle(q, 'snowrealm-official', 'flow-test'))).blocks).toEqual(body('v2'));
  });

  it('stale base_version is a conflict; editing after approval invalidates the approval', async () => {
    await expect(withTenant(db, A, (q) => saveVersion(q, A, id, { title: '流程測試', excerpt: '', blocks: body('x'), base_version: 1 })))
      .rejects.toMatchObject({ code: 'conflict' });
    await withTenant(db, A, (q) => saveVersion(q, A, id, { title: '流程測試', excerpt: '', blocks: body('v3'), base_version: 2 }));
    await withTenant(db, A, (q) => transition(q, A, id, 'submit', { version: 3 }));
    await withTenant(db, A, (q) => transition(q, A, id, 'approve', { version: 3 }));
    await withTenant(db, A, (q) => saveVersion(q, A, id, { title: '流程測試', excerpt: '', blocks: body('sneaky'), base_version: 3 }));
    const st = await withTenant(db, A, async (q) => (await q.query<{ status: string; approved_hash: string | null }>(`select status, approved_hash from articles where id = $1`, [id])).rows[0]);
    expect(st).toEqual({ status: 'draft', approved_hash: null });
    await expect(withTenant(db, A, (q) => transition(q, A, id, 'publish', { version: 4 }))).rejects.toMatchObject({ code: 'rule_violation' });
  });

  it('product blocks must reference published products', async () => {
    await expect(withTenant(db, A, (q) => createArticle(q, A, { slug: 'bad-product', title: '壞連結', excerpt: '',
      blocks: [{ type: 'product', product_id: '0f0f0f0f-0000-4000-8000-000000000999' }] }))).rejects.toMatchObject({ code: 'rule_violation' });
  });
});

describe('scheduling and suspension', () => {
  it('scheduled articles publish when due; suspended tenants do not', async () => {
    const a = await withTenant(db, A, (q) => createArticle(q, A, { slug: 'sched-a', title: '排程 A', excerpt: '', blocks: body('a') }));
    const b = await withTenant(db, B, (q) => createArticle(q, B, { slug: 'sched-b', title: '排程 B', excerpt: '', blocks: body('b') }));
    const now = new Date('2026-11-28T00:00:00Z');
    for (const [ctx, x] of [[A, a], [B, b]] as const) {
      await withTenant(db, ctx, (q) => transition(q, ctx, x.id, 'submit', { version: 1 }));
      await withTenant(db, ctx, (q) => transition(q, ctx, x.id, 'approve', { version: 1 }));
      await withTenant(db, ctx, (q) => transition(q, ctx, x.id, 'schedule', { version: 1, scheduled_at: '2026-11-29T00:00:00Z', now }));
    }
    expect(await runScheduledPublishing(db, new Date('2026-11-28T12:00:00Z'))).toEqual([]);
    await db.query(`update tenants set status = 'suspended' where id = $1`, [IDS.tenants.creatorB]);
    const done = await runScheduledPublishing(db, new Date('2026-11-29T00:00:01Z'));
    expect(done).toEqual([a.id]);
    // suspension also hides already-published creator content
    await expect(withPublic(db, (q) => getPublicArticle(q, 'creator-b', 'student-laptop-picks'))).rejects.toMatchObject({ code: 'not_found' });
    await db.query(`update tenants set status = 'active' where id = $1`, [IDS.tenants.creatorB]);
  });

  it('scheduling in the past is refused', async () => {
    const a = await withTenant(db, A, (q) => createArticle(q, A, { slug: 'sched-past', title: '過去排程', excerpt: '', blocks: body('x') }));
    await withTenant(db, A, (q) => transition(q, A, a.id, 'submit', { version: 1 }));
    await withTenant(db, A, (q) => transition(q, A, a.id, 'approve', { version: 1 }));
    await expect(withTenant(db, A, (q) => transition(q, A, a.id, 'schedule', { version: 1, scheduled_at: '2020-01-01T00:00:00Z' })))
      .rejects.toMatchObject({ code: 'rule_violation' });
  });
});

describe('official recommendation is separate from publishing', () => {
  it('candidate → reviewed → featured puts a creator article in the official journal', async () => {
    const isListed = async () => (await withPublic(db, (q) => listJournal(q, { officialSlug: 'snowrealm-official', limit: 50 }))).some((a) => a.slug === 'student-laptop-picks');
    expect(await isListed()).toBe(false);
    await nominateForOfficial(db, IDS.article(5));
    expect(await isListed()).toBe(false);
    await expect(decideOfficialFeature(db, IDS.article(5), 'featured', IDS.users.official)).rejects.toMatchObject({ code: 'rule_violation' });
    await decideOfficialFeature(db, IDS.article(5), 'reviewed', IDS.users.official);
    await decideOfficialFeature(db, IDS.article(5), 'featured', IDS.users.official);
    expect(await isListed()).toBe(true);
  });
  it('drafts cannot be nominated, and the runtime role cannot self-feature', async () => {
    await expect(nominateForOfficial(db, IDS.article(4))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(withTenant(db, B, (q) => q.query(`update official_features set status = 'featured'`))).rejects.toThrow(/permission denied/);
  });
});
