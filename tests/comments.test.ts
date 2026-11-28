/** Reader comments: pending by default, moderation per tenant, anonymous limits, no submitter data leaks. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listApprovedComments, listCommentsForModeration, moderateComment, pendingCommentCount, submitComment, submitterHash, validateComment } from '@sr/content';
import { IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const ALL = new Set(['content:edit', 'content:publish']);
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: ALL };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: ALL };
const EDITOR_ONLY = { ...A, permissions: new Set(['content:edit']) };

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('validation', () => {
  it('strips control and bidi characters, limits links', () => {
    expect(validateComment({ name: ' 阿‮b ', body: 'hi\u0000 there' })).toEqual({ name: '阿b', body: 'hi there' });
    expect(() => validateComment({ name: 'x', body: 'https://a.tw https://b.tw https://c.tw' })).toThrowError(/留言格式/);
    expect(() => validateComment({ name: '', body: 'ok' })).toThrowError();
  });
  it('submitter hash rotates daily and never contains the IP', () => {
    const d1 = submitterHash('1.2.3.4', 's', new Date('2026-11-29T01:00:00Z'));
    expect(d1).not.toContain('1.2.3.4');
    expect(submitterHash('1.2.3.4', 's', new Date('2026-11-29T20:00:00Z'))).toBe(d1);
    expect(submitterHash('1.2.3.4', 's', new Date('2026-11-30T01:00:00Z'))).not.toBe(d1);
  });
});

describe('submission and moderation', () => {
  it('seeded: only approved comments are public', async () => {
    const pub = await withPublic(db, (q) => listApprovedComments(q, IDS.article(1)));
    expect(pub.map((c) => c.author_name)).toEqual(['阿哲（合成）', '小魚（合成）']);
    expect(Object.keys(pub[0]!)).not.toContain('submitter_hash');
  });

  it('anonymous submission lands pending and is invisible until approved', async () => {
    const r = await withPublic(db, (q) => submitComment(q, { articleId: IDS.article(1), name: '讀者', body: '請問有學生方案嗎？', submitter: 'x'.repeat(64) }));
    expect(r.status).toBe('pending');
    expect((await withPublic(db, (q) => listApprovedComments(q, IDS.article(1)))).some((c) => c.id === r.id)).toBe(false);
    const queue = await withTenant(db, A, (q) => listCommentsForModeration(q));
    expect(queue.some((c) => c.id === r.id)).toBe(true);
    await withTenant(db, A, (q) => moderateComment(q, A, r.id, 'approve'));
    expect((await withPublic(db, (q) => listApprovedComments(q, IDS.article(1)))).some((c) => c.id === r.id)).toBe(true);
    const audit = await db.query(`select 1 from audit_events where action = 'comment.approve' and resource_ref = $1`, [`article_comments/${r.id}`]);
    expect(audit.rows.length).toBe(1);
  });

  it('drafts cannot receive comments', async () => {
    await expect(withPublic(db, (q) => submitComment(q, { articleId: IDS.article(4), name: 'x', body: '草稿留言', submitter: 'y'.repeat(64) })))
      .rejects.toMatchObject({ code: 'not_found' });
  });

  it('rate limits a submitter to 3 per 10 minutes', async () => {
    const s = 'z'.repeat(64);
    for (let i = 0; i < 3; i++) await withPublic(db, (q) => submitComment(q, { articleId: IDS.article(2), name: 'r', body: `第 ${i} 則`, submitter: s }));
    await expect(withPublic(db, (q) => submitComment(q, { articleId: IDS.article(2), name: 'r', body: '第 4 則', submitter: s })))
      .rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('anonymous cannot insert directly, read pending, or read submitter hashes', async () => {
    await expect(withPublic(db, (q) => q.query(`insert into article_comments (tenant_id, article_id, author_name, body, status, submitter_hash)
      values ($1,$2,'x','直接寫入','approved','h')`, [IDS.tenants.official, IDS.article(1)]))).rejects.toThrow();
    const pending = await withPublic(db, (q) => q.query(`select id from article_comments where status = 'pending'`));
    expect(pending.rows.length).toBe(0);
    await expect(withPublic(db, (q) => q.query(`select submitter_hash from article_comments`))).rejects.toThrow();
  });

  it('another tenant cannot see or moderate the official queue', async () => {
    const before = await withTenant(db, A, (q) => pendingCommentCount(q));
    expect(before).toBeGreaterThan(0);
    const queueB = await withTenant(db, B, (q) => listCommentsForModeration(q));
    expect(queueB.length).toBe(0);
    const target = (await withTenant(db, A, (q) => listCommentsForModeration(q)))[0]!;
    await expect(withTenant(db, B, (q) => moderateComment(q, B, target.id, 'approve'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('moderation needs content:publish and rejection keeps a reason', async () => {
    const target = (await withTenant(db, A, (q) => listCommentsForModeration(q)))[0]!;
    await expect(withTenant(db, A, (q) => moderateComment(q, EDITOR_ONLY, target.id, 'approve'))).rejects.toMatchObject({ code: 'forbidden' });
    await withTenant(db, A, (q) => moderateComment(q, A, target.id, 'reject', '與文章無關'));
    const rejected = await withTenant(db, A, (q) => listCommentsForModeration(q, 'rejected'));
    expect(rejected.find((c) => c.id === target.id)?.reject_reason).toBe('與文章無關');
  });
});
