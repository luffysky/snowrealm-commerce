/** Studio (SPEC §09, QA-05, AC-06) with the mock channel: approval bound to content, 429 / 401 / unknown handling, no duplicate posts. */
import { beforeEach, describe, expect, it } from 'vitest';
import { dispatchOutbox, listNotifications, notificationsConsumer } from '@sr/core';
import { IDS, withTenant, type Db } from '@sr/db';
import {
  approveSocialPost, cancelSocialPost, connectMockAccount, createSocialPost, HOLD_ARTICLE_UPDATED, listSocialAccounts, listSocialPosts, mockAdapter, postHash,
  refreshSocialPost, retrySocialTarget, runSocialPublishing, scheduleSocialPost, setSocialAccountState, socialCalendar, SocialAdapterError, updateSocialTarget,
  type MockMode, type SocialAdapter,
} from '@sr/social';
import { randomBytes } from 'node:crypto';
import { LocalVault, SecretValue } from '@sr/vault';
import { freshDb } from './helpers.ts';

/** Publishes a new version of an article (owner connection), as the content workflow would. */
async function republish(db: Db, articleId: string): Promise<void> {
  await db.query(`insert into article_versions (tenant_id, article_id, version, title, excerpt, blocks, source_refs, content_hash, created_by)
    select tenant_id, article_id, version + 1, title || '（更新）', excerpt, blocks, source_refs, content_hash || 'x', created_by
      from article_versions where article_id = $1 and version = (select published_version from articles where id = $1)`, [articleId]);
  await db.query(`update articles set current_version = published_version + 1, published_version = published_version + 1 where id = $1`, [articleId]);
}
const vaultFor = () => new LocalVault({ keyring: new Map([[1, randomBytes(32)]]) });

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const ARTICLE = IDS.article(5); // creator B's published article
const NOW = new Date('2026-12-01T00:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
const asB = <T>(db: Db, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, B, fn);
const posts = (db: Db) => asB(db, (q) => listSocialPosts(q));
const mockCount = async (db: Db) => (await db.query<{ n: number }>(`select count(*)::int as n from mock_channel_posts`)).rows[0]!.n;

async function scheduled(db: Db, modes: MockMode[]): Promise<{ postId: string; accounts: string[] }> {
  const accounts: string[] = [];
  for (const [i, m] of modes.entries()) accounts.push(await asB(db, (q) => connectMockAccount(q, B, `測試渠道 ${i}`, m)));
  const postId = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: accounts.map((a, i) => ({ accountId: a, text: `合成貼文 ${i} https://example.invalid/x` })) }));
  await asB(db, (q) => approveSocialPost(q, B, postId, 1));
  await asB(db, (q) => scheduleSocialPost(q, B, postId, later(10), 'Asia/Taipei', NOW));
  return { postId, accounts };
}

describe('studio', () => {
  let db: Db;
  let adapters: Record<string, SocialAdapter>;
  beforeEach(async () => { db = await freshDb(); adapters = { mock: mockAdapter(db) }; });

  it('draft → approved (bound to content) → scheduled (UTC + zone); editing after approval needs a new approval', async () => {
    const a = await asB(db, (q) => connectMockAccount(q, B, '渠道', 'ok'));
    const id = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: a, text: '第一版' }] }));
    await asB(db, (q) => approveSocialPost(q, B, id, 1));
    await asB(db, (q) => updateSocialTarget(q, B, id, a, '第二版'));
    let p = (await posts(db))[0]!;
    expect(p).toMatchObject({ status: 'draft', version: 2, approved: false });
    await expect(asB(db, (q) => scheduleSocialPost(q, B, id, later(10), 'Asia/Taipei', NOW))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(asB(db, (q) => approveSocialPost(q, B, id, 1))).rejects.toMatchObject({ code: 'conflict' }); // stale version
    await asB(db, (q) => approveSocialPost(q, B, id, 2));
    await expect(asB(db, (q) => scheduleSocialPost(q, B, id, later(0), 'Asia/Taipei', NOW))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(asB(db, (q) => scheduleSocialPost(q, B, id, later(10), 'Mars/Base', NOW))).rejects.toMatchObject({ code: 'bad_request' });
    await asB(db, (q) => scheduleSocialPost(q, B, id, later(10), 'Asia/Taipei', NOW));
    p = (await posts(db))[0]!;
    expect(p).toMatchObject({ status: 'scheduled', scheduled_at: later(10).toISOString(), timezone: 'Asia/Taipei' });
    await expect(asB(db, (q) => updateSocialTarget(q, B, id, a, '排程後偷改'))).rejects.toMatchObject({ code: 'conflict' });
    const ev = (await db.query<{ type: string }>(`select type from outbox where aggregate_id = $1`, [id])).rows.map((r) => r.type);
    expect(ev).toEqual(['social.publication_requested.v1']);
  });

  it('only own published articles; text is checked against the channel limit', async () => {
    const a = await asB(db, (q) => connectMockAccount(q, B, '渠道', 'ok'));
    await expect(asB(db, (q) => createSocialPost(q, B, { articleId: IDS.article(1), targets: [{ accountId: a, text: 'x' }] }))).rejects.toMatchObject({ code: 'not_found' });
    await expect(asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: a, text: '字'.repeat(281) }] }))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: a, text: '<b></b>' }] }))).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('nothing goes out before the scheduled time; then each channel publishes once', async () => {
    const { postId } = await scheduled(db, ['ok', 'ok']);
    expect(await runSocialPublishing(db, adapters, later(5))).toMatchObject({ published: 0 });
    expect(await runSocialPublishing(db, adapters, later(11))).toMatchObject({ published: 2 });
    expect(await runSocialPublishing(db, adapters, later(30))).toMatchObject({ published: 0 }); // nothing re-sent
    expect(await mockCount(db)).toBe(2);
    const p = (await posts(db)).find((x) => x.id === postId)!;
    expect(p.status).toBe('done');
    expect(p.targets.every((t) => t.state === 'published' && t.external_id?.startsWith('mock-'))).toBe(true);
  });

  it('429 waits for Retry-After, then succeeds; other channels are not held back', async () => {
    const { postId } = await scheduled(db, ['ok', 'rate_limit_once']);
    expect(await runSocialPublishing(db, adapters, later(11))).toMatchObject({ published: 1, retrying: 1 });
    let t = (await posts(db)).find((x) => x.id === postId)!.targets;
    const waiting = t.find((x) => x.state === 'retry_wait')!;
    expect(waiting.next_attempt_at).toBe(new Date(later(11).getTime() + 60_000).toISOString());
    expect(await runSocialPublishing(db, adapters, later(11.5))).toMatchObject({ published: 0 }); // too early
    expect(await runSocialPublishing(db, adapters, later(12.1))).toMatchObject({ published: 1 });
    t = (await posts(db)).find((x) => x.id === postId)!.targets;
    expect(t.map((x) => x.state)).toEqual(['published', 'published']);
    expect(await mockCount(db)).toBe(2);
  });

  it('401 stops: the target fails, the account needs re-authorisation, and later posts on it are not sent', async () => {
    const { accounts } = await scheduled(db, ['unauthorized', 'ok']);
    expect(await runSocialPublishing(db, adapters, later(11))).toMatchObject({ published: 1, failed: 1 });
    const acc = (await db.query<{ state: string }>(`select state from social_accounts where id = $1`, [accounts[0]])).rows[0]!;
    expect(acc.state).toBe('reauth_required');
    // a second post queued on the same account is not sent
    const p2 = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: accounts[1]!, text: '第二篇' }] }));
    await db.query(`insert into social_targets (tenant_id, post_id, account_id, text, state) values ($1,$2,$3,'不應送出','queued')`, [B.tenantId, p2, accounts[0]]);
    await runSocialPublishing(db, adapters, later(20));
    const t = (await posts(db)).find((x) => x.id === p2)!.targets.find((x) => x.account_id === accounts[0])!;
    expect(t).toMatchObject({ state: 'failed', last_error: expect.stringContaining('授權已失效') });
    expect(await mockCount(db)).toBe(1);
  });

  it('a revoked account never sends a scheduled post (AC-06)', async () => {
    const { postId, accounts } = await scheduled(db, ['ok']);
    await asB(db, (q) => setSocialAccountState(q, B, accounts[0]!, 'revoked'));
    await runSocialPublishing(db, adapters, later(11));
    expect((await posts(db)).find((x) => x.id === postId)!.targets[0]!.state).toBe('failed');
    expect(await mockCount(db)).toBe(0);
  });

  it('an unknown result is looked up first and never posted twice', async () => {
    const { postId } = await scheduled(db, ['unknown_once']);
    expect(await runSocialPublishing(db, adapters, later(11))).toMatchObject({ published: 0, retrying: 1 });
    expect(await mockCount(db)).toBe(1); // the platform did receive it
    let t = (await posts(db)).find((x) => x.id === postId)!.targets[0]!;
    expect(t).toMatchObject({ state: 'publishing', last_error: expect.stringContaining('結果不明') });
    expect(await runSocialPublishing(db, adapters, later(12.5))).toMatchObject({ published: 1, checked: 1 });
    t = (await posts(db)).find((x) => x.id === postId)!.targets[0]!;
    expect(t.state).toBe('published');
    expect(await mockCount(db)).toBe(1);
  });

  it('retries give up after the maximum attempts', async () => {
    let calls = 0;
    const flaky: SocialAdapter = { provider: 'mock', maxLength: 280, lookup: async () => null,
      publish: async () => { calls++; throw new SocialAdapterError({ kind: 'rate_limited', retryAfterSec: 1 }); } };
    const { postId } = await scheduled(db, ['ok']);
    for (let i = 0; i < 8; i++) await runSocialPublishing(db, { mock: flaky }, later(11 + i));
    expect(calls).toBe(5);
    expect((await posts(db)).find((x) => x.id === postId)!.targets[0]).toMatchObject({ state: 'failed', last_error: expect.stringContaining('重試 5 次') });
  });

  it('cancel stops what has not gone out', async () => {
    const { postId } = await scheduled(db, ['ok', 'ok']);
    await asB(db, (q) => cancelSocialPost(q, B, postId));
    await runSocialPublishing(db, adapters, later(11));
    expect((await posts(db)).find((x) => x.id === postId)!.targets.map((t) => t.state)).toEqual(['cancelled', 'cancelled']);
    expect(await mockCount(db)).toBe(0);
  });

  it('completion notifies the workspace with counts only', async () => {
    await scheduled(db, ['ok', 'unauthorized']);
    await runSocialPublishing(db, adapters, later(11));
    await dispatchOutbox(db, [notificationsConsumer]);
    const n = (await asB(db, (q) => listNotifications(q))).find((x) => x.kind.startsWith('social.'))!;
    expect(n).toMatchObject({ kind: 'social.publication_partial', title: '社群貼文發布完成：1 個渠道成功、1 個失敗', link: '/admin/studio' });
  });

  it('tenant isolation and the content hash', async () => {
    const { postId } = await scheduled(db, ['ok']);
    expect(await withTenant(db, OFF, (q) => listSocialPosts(q))).toEqual([]);
    await expect(withTenant(db, OFF, (q) => cancelSocialPost(q, OFF, postId))).rejects.toMatchObject({ code: 'not_found' });
    await expect(asB(db, (q) => q.query(`update social_targets set external_id = 'x'`))).rejects.toThrow(/permission denied/);
    expect(postHash('a', 1, [{ account_id: 'b', text: 'x' }, { account_id: 'a', text: 'y' }])).toBe(postHash('a', 1, [{ account_id: 'a', text: 'y' }, { account_id: 'b', text: 'x' }]));
  });

  it('a post whose article got a new version cannot be approved or scheduled until it is refreshed', async () => {
    const a = await asB(db, (q) => connectMockAccount(q, B, '渠道', 'ok'));
    const id = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: a, text: '分享' }] }));
    await republish(db, ARTICLE);
    expect((await posts(db))[0]).toMatchObject({ stale: true, article_version: 1, current_article_version: 2 });
    await expect(asB(db, (q) => approveSocialPost(q, B, id, 1))).rejects.toMatchObject({ code: 'rule_violation' });
    await asB(db, (q) => refreshSocialPost(q, B, id));
    expect((await posts(db))[0]).toMatchObject({ stale: false, article_version: 2, version: 2, status: 'draft' });
    await asB(db, (q) => approveSocialPost(q, B, id, 2));
    await asB(db, (q) => scheduleSocialPost(q, B, id, later(10), 'Asia/Taipei', NOW));
  });

  it('an article updated after scheduling holds the post at its time: nothing is sent, it needs re-approval, the workspace is told', async () => {
    const { postId } = await scheduled(db, ['ok']);
    await republish(db, ARTICLE);
    const r = await runSocialPublishing(db, adapters, later(11));
    expect(r).toMatchObject({ held: 1, published: 0 });
    expect(await mockCount(db)).toBe(0);
    const p = (await posts(db))[0]!;
    expect(p).toMatchObject({ status: 'draft', approved: false, hold_reason: HOLD_ARTICLE_UPDATED, stale: true });
    expect(p.targets[0]!.state).toBe('draft');
    await dispatchOutbox(db, [notificationsConsumer]);
    expect((await asB(db, (q) => listNotifications(q))).map((n) => n.kind)).toContain('social.publication_held');
    await asB(db, (q) => refreshSocialPost(q, B, postId));
    expect((await posts(db))[0]!.hold_reason).toBeNull();
    // a post that has already started is not held: what went out stays out
    expect((await runSocialPublishing(db, adapters, later(20))).held).toBe(0);
  });

  it('a failed channel can be retried on its own with the same key; no duplicate post; the post completes again', async () => {
    const { postId, accounts } = await scheduled(db, ['ok', 'unauthorized']);
    await runSocialPublishing(db, adapters, later(11));
    let p = (await posts(db))[0]!;
    expect(p.status).toBe('done');
    const bad = p.targets.find((t) => t.account_id === accounts[1])!;
    expect(bad.state).toBe('failed');
    await expect(asB(db, (q) => retrySocialTarget(q, B, postId, accounts[1]!))).rejects.toMatchObject({ code: 'rule_violation' }); // re-authorise first
    await expect(asB(db, (q) => retrySocialTarget(q, B, postId, accounts[0]!))).rejects.toMatchObject({ code: 'conflict' }); // already published
    await db.query(`update social_accounts set settings = '{"mock_mode":"ok"}' where id = $1`, [accounts[1]]); // the platform accepts it again
    await asB(db, (q) => setSocialAccountState(q, B, accounts[1]!, 'active'));
    const key = (await db.query<{ k: string }>(`select idempotency_key as k from social_targets where account_id = $1`, [accounts[1]])).rows[0]!.k;
    await asB(db, (q) => retrySocialTarget(q, B, postId, accounts[1]!));
    expect((await posts(db))[0]!.status).toBe('scheduled');
    await runSocialPublishing(db, adapters, later(12));
    p = (await posts(db))[0]!;
    expect(p.status).toBe('done');
    expect(p.targets.every((t) => t.state === 'published')).toBe(true);
    expect((await db.query<{ k: string }>(`select idempotency_key as k from social_targets where account_id = $1`, [accounts[1]])).rows[0]!.k).toBe(key);
    expect(await mockCount(db)).toBe(2);
    expect((await db.query(`select 1 from outbox where aggregate_id = $1 and type = 'social.publication_completed.v1'`, [postId])).rows).toHaveLength(2);
  });

  it('mock credentials live in the Vault: the row holds only the reference; revoking destroys it; a missing credential stops and asks for re-authorisation', async () => {
    const vault = vaultFor();
    const a = await asB(db, (q) => connectMockAccount(q, B, '有憑證的渠道', 'ok', vault));
    const ref = (await db.query<{ r: string }>(`select credential_ref as r from social_accounts where id = $1`, [a])).rows[0]!.r;
    expect(ref).toBe(`vault://t/${B.tenantId}/social/${a}`);
    expect((await asB(db, (q) => listSocialAccounts(q))).find((x) => x.id === a)?.has_credential).toBe(true);
    const id = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: a, text: '有憑證' }] }));
    await asB(db, (q) => approveSocialPost(q, B, id, 1));
    await asB(db, (q) => scheduleSocialPost(q, B, id, later(10), 'Asia/Taipei', NOW));
    expect((await runSocialPublishing(db, adapters, later(11), vault)).published).toBe(1);
    // the credential disappears from the vault (e.g. rotated away) → stop, never send without it
    const id2 = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: a, text: '第二則' }] }));
    await asB(db, (q) => approveSocialPost(q, B, id2, 1));
    await asB(db, (q) => scheduleSocialPost(q, B, id2, later(30), 'Asia/Taipei', NOW));
    await vault.revoke(ref, { tenantId: B.tenantId, purpose: 'test', actorId: null });
    expect((await runSocialPublishing(db, adapters, later(31), vault)).failed).toBe(1);
    expect((await asB(db, (q) => listSocialAccounts(q))).find((x) => x.id === a)?.state).toBe('reauth_required');
    expect((await posts(db)).find((p) => p.id === id2)!.targets[0]!.last_error).toContain('找不到帳號憑證');
    // re-authorising issues a new credential; revoking destroys it and clears the reference
    await asB(db, (q) => setSocialAccountState(q, B, a, 'active', vault));
    await expect(vault.resolve(ref, { tenantId: B.tenantId, purpose: 'test', actorId: null })).resolves.toBeDefined();
    await asB(db, (q) => setSocialAccountState(q, B, a, 'revoked', vault));
    await expect(vault.resolve(ref, { tenantId: B.tenantId, purpose: 'test', actorId: null })).rejects.toMatchObject({ code: 'revoked' });
    expect((await db.query<{ r: string | null }>(`select credential_ref as r from social_accounts where id = $1`, [a])).rows[0]!.r).toBeNull();
    // a wrong credential is refused by the channel like a real 401
    const b = await asB(db, (q) => connectMockAccount(q, B, '假憑證', 'ok', vault));
    await vault.put(`vault://t/${B.tenantId}/social/${b}`, new SecretValue('not-a-mock-credential'), { tenantId: B.tenantId, purpose: 'test', actorId: null });
    const id3 = await asB(db, (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: b, text: '第三則' }] }));
    await asB(db, (q) => approveSocialPost(q, B, id3, 1));
    await asB(db, (q) => scheduleSocialPost(q, B, id3, later(40), 'Asia/Taipei', NOW));
    await runSocialPublishing(db, adapters, later(41), vault);
    expect((await posts(db)).find((p) => p.id === id3)!.targets[0]!.last_error).toContain('401');
    expect(JSON.stringify(await db.query(`select * from audit_events where action like 'vault.%'`))).not.toContain('mock-cred-');
  });

  it('the calendar lists scheduled and finished posts in the window only, tenant-scoped', async () => {
    const { postId } = await scheduled(db, ['ok']);
    const draft = await asB(db, async (q) => createSocialPost(q, B, { articleId: ARTICLE, targets: [{ accountId: (await listSocialAccounts(q))[0]!.id, text: '草稿' }] }));
    const items = await asB(db, (q) => socialCalendar(q, NOW, later(60)));
    expect(items.map((i) => i.post_id)).toEqual([postId]);
    expect(items[0]).toMatchObject({ status: 'scheduled', at: later(10).toISOString() });
    expect(items[0]!.targets[0]!.state).toBe('scheduled');
    expect(items.some((i) => i.post_id === draft)).toBe(false);
    expect(await asB(db, (q) => socialCalendar(q, later(60), later(120)))).toEqual([]);
    expect(await withTenant(db, OFF, (q) => socialCalendar(q, NOW, later(60)))).toEqual([]);
  });

  it('Copy Studio item 19: an approved copy draft becomes a post bound to its approved version; later edits hold it', async () => {
    const { createCopyDraft, approveCopy, saveCopyVersion, DISCLOSURE_LINE } = await import('@sr/copy');
    const { createSocialPostFromCopy, HOLD_COPY_CHANGED, shareableCopy } = await import('@sr/social');
    const a = await asB(db, (q) => connectMockAccount(q, B, '文案渠道', 'ok'));
    const body = `## 桌面好物\n**三個重點**：尺寸、材質、固定方式。\n\n${DISCLOSURE_LINE}`;
    const c = await asB(db, (q) => createCopyDraft(q, B, { kind: 'social', title: '桌面好物貼文', body }));
    await expect(asB(db, (q) => createSocialPostFromCopy(q, B, { copyDraftId: c, accountIds: [a] }))).rejects.toMatchObject({ code: 'rule_violation' }); // not approved
    await asB(db, (q) => approveCopy(q, B, c, 1));
    expect((await asB(db, (q) => shareableCopy(q))).map((x) => x.id)).toContain(c);
    const id = await asB(db, (q) => createSocialPostFromCopy(q, B, { copyDraftId: c, accountIds: [a] }));
    let p = (await posts(db)).find((x) => x.id === id)!;
    expect(p).toMatchObject({ source: 'copy', copy_draft_id: c, article_id: null, article_title: '桌面好物貼文', article_version: 1, stale: false });
    expect(p.targets[0]!.text).toBe(`桌面好物\n三個重點：尺寸、材質、固定方式。\n\n${DISCLOSURE_LINE}`); // markdown marks removed, words unchanged
    await expect(asB(db, (q) => refreshSocialPost(q, B, id))).rejects.toMatchObject({ code: 'conflict' });
    await asB(db, (q) => approveSocialPost(q, B, id, 1));
    await asB(db, (q) => scheduleSocialPost(q, B, id, later(10), 'Asia/Taipei', NOW));
    // the copy is edited after scheduling → the post is held at its time, nothing is sent
    await asB(db, (q) => saveCopyVersion(q, B, c, { body: body + '\n補一句', baseVersion: 1 }));
    expect((await runSocialPublishing(db, adapters, later(11))).held).toBe(1);
    p = (await posts(db)).find((x) => x.id === id)!;
    expect(p).toMatchObject({ status: 'draft', hold_reason: HOLD_COPY_CHANGED });
    expect(await mockCount(db)).toBe(0);
    expect((await asB(db, (q) => shareableCopy(q))).map((x) => x.id)).not.toContain(c);
    // re-approved copy → a new post goes out normally
    await asB(db, (q) => approveCopy(q, B, c, 2));
    const id2 = await asB(db, (q) => createSocialPostFromCopy(q, B, { copyDraftId: c, accountIds: [a] }));
    await asB(db, (q) => approveSocialPost(q, B, id2, 1));
    await asB(db, (q) => scheduleSocialPost(q, B, id2, later(20), 'Asia/Taipei', NOW));
    expect((await runSocialPublishing(db, adapters, later(21))).published).toBe(1);
    // too long for the channel → refused, never cut
    const long = await asB(db, (q) => createCopyDraft(q, B, { kind: 'social', title: '長文', body: '桌面收納重點說明。'.repeat(40) + DISCLOSURE_LINE }));
    await asB(db, (q) => approveCopy(q, B, long, 1));
    await expect(asB(db, (q) => createSocialPostFromCopy(q, B, { copyDraftId: long, accountIds: [a] }))).rejects.toMatchObject({ message: expect.stringContaining('超過這個渠道的 280 字上限') });
    // the DB refuses a post with two sources or none
    await expect(db.query(`insert into social_posts (tenant_id, content_hash, created_by) values ($1, repeat('a',64), $2)`, [B.tenantId, B.userId])).rejects.toThrow(/check constraint/);
  });
});
