/** Blog upgrades: blocks (h3, callout), TOC + reading time, series, CJK search, preview links. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blocksToDraftText, createArticle, createPreviewLink, createSeries, getPreview, parseDraftText, readingStats, revokePreviewLinks,
  searchArticles, seriesNavigation, setArticleSeries, tableOfContents, type Block,
} from '@sr/content';
import { IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const ALL = new Set(['content:edit', 'content:publish']);
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: ALL };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: ALL };

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('blocks', () => {
  it('parses h3 and callouts and round-trips', () => {
    const b = parseDraftText('## 大標\n\n### 小標\n\n> [!warn] 注意運費\n\n> 一般提示');
    expect(b).toEqual([{ type: 'h2', text: '大標' }, { type: 'h3', text: '小標' }, { type: 'callout', variant: 'warn', text: '注意運費' }, { type: 'tip', text: '一般提示' }]);
    expect(parseDraftText(blocksToDraftText(b))).toEqual(b);
  });
  it('TOC uses positional ids and reading time counts CJK', () => {
    const blocks: Block[] = [{ type: 'h2', text: '一' }, { type: 'p', text: '字'.repeat(800) }, { type: 'h3', text: '二' }];
    expect(tableOfContents(blocks)).toEqual([{ id: 'sec-0', text: '一', level: 2 }, { id: 'sec-2', text: '二', level: 3 }]);
    expect(readingStats(blocks).minutes).toBe(2);
  });
});

describe('series', () => {
  it('seeded series lists published parts in order with prev/next', async () => {
    const nav = await withPublic(db, (q) => seriesNavigation(q, IDS.article(2)));
    expect(nav?.series.title).toBe('新手選購入門');
    expect(nav?.items.map((i) => i.slug)).toEqual(['laptop-buying-guide-2026', 'camera-for-creators', 'light-camping-checklist']);
    expect(nav?.prev?.slug).toBe('laptop-buying-guide-2026');
    expect(nav?.next?.slug).toBe('light-camping-checklist');
    expect(nav?.position).toBe(2);
  });
  it('drafts in a series are not listed publicly', async () => {
    await withTenant(db, A, (q) => setArticleSeries(q, A, IDS.article(4), IDS.series(1), 4));
    const nav = await withPublic(db, (q) => seriesNavigation(q, IDS.article(1)));
    expect(nav?.items.length).toBe(3);
  });
  it('another tenant cannot attach to or create into someone else’s series', async () => {
    const own = await withTenant(db, B, (q) => createArticle(q, B, { slug: 'b-series-test', title: 'B 文章', excerpt: '', blocks: [{ type: 'p', text: 'x' }] }));
    await expect(withTenant(db, B, (q) => setArticleSeries(q, B, own.id, IDS.series(1), 1))).rejects.toMatchObject({ code: 'not_found' });
    const s = await withTenant(db, B, (q) => createSeries(q, B, { slug: 'b-only', title: 'B 的系列' }));
    await expect(withTenant(db, B, (q) => setArticleSeries(q, B, own.id, s.id, 1))).resolves.toBeUndefined();
  });
});

describe('search', () => {
  it('finds Chinese substrings in body text and ranks title matches first', async () => {
    const hits = await withPublic(db, (q) => searchArticles(q, { query: '離插座', officialSlug: 'snowrealm-official' }));
    expect(hits.map((h) => h.slug)).toEqual(['laptop-buying-guide-2026']); // phrase only appears in the body
    const t = await withPublic(db, (q) => searchArticles(q, { query: '露營', officialSlug: 'snowrealm-official' }));
    expect(t[0]!.slug).toBe('light-camping-checklist');
    expect(t[0]!.snippet).toContain('露營');
  });
  it('never returns drafts or unfeatured creator posts on the official journal', async () => {
    const d = await withPublic(db, (q) => searchArticles(q, { query: '草稿', officialSlug: 'snowrealm-official' }));
    expect(d.some((h) => h.slug === 'desk-setup-upgrade')).toBe(false);
    const c = await withPublic(db, (q) => searchArticles(q, { query: '學生', officialSlug: 'snowrealm-official' }));
    expect(c.some((h) => h.slug === 'student-laptop-picks')).toBe(false);
  });
  it('escapes LIKE wildcards', async () => {
    expect(await withPublic(db, (q) => searchArticles(q, { query: '%', officialSlug: 'snowrealm-official' }))).toEqual([]);
  });
});

describe('preview links', () => {
  it('a token shows the current draft; revoked or expired tokens show nothing', async () => {
    const { token } = await withTenant(db, A, (q) => createPreviewLink(q, A, IDS.article(4), 1));
    const p = await withPublic(db, (q) => getPreview(q, token));
    expect(p?.status).toBe('draft');
    expect(p?.slug).toBe('desk-setup-upgrade');
    await withTenant(db, A, (q) => revokePreviewLinks(q, A, IDS.article(4)));
    expect(await withPublic(db, (q) => getPreview(q, token))).toBeNull();
    const e = await withTenant(db, A, (q) => createPreviewLink(q, A, IDS.article(4), 1));
    await db.query(`update article_preview_tokens set expires_at = now() - interval '1 second', created_at = now() - interval '2 hours' where revoked_at is null`);
    expect(await withPublic(db, (q) => getPreview(q, e.token))).toBeNull();
  });
  it('only a hash is stored, malformed tokens are rejected, other tenants cannot mint links', async () => {
    const { token } = await withTenant(db, A, (q) => createPreviewLink(q, A, IDS.article(4), 1));
    const stored = await db.query<{ n: number }>(`select count(*)::int as n from article_preview_tokens where token_hash = $1`, [token]);
    expect(stored.rows[0]!.n).toBe(0);
    expect(await withPublic(db, (q) => getPreview(q, 'short'))).toBeNull();
    await expect(withTenant(db, B, (q) => createPreviewLink(q, B, IDS.article(4), 1))).rejects.toMatchObject({ code: 'not_found' });
    const n = await withPublic(db, async (q) => (await q.query<{ n: number }>(`select count(*)::int as n from article_preview_tokens`)).rows[0]!.n);
    expect(n).toBe(0); // anonymous cannot list tokens
  });
});
