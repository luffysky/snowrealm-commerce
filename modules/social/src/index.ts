import { createHash, randomUUID } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';
import { MOCK_MODES, SocialAdapterError, type MockMode, type SocialAdapter } from './adapter.ts';

export * from './adapter.ts';

/**
 * Studio, first step (SPEC §09). Post lifecycle: draft → approved (bound to the content hash) → scheduled (UTC + IANA zone)
 * → done / cancelled. Each channel target: scheduled → queued → publishing → published / retry_wait / failed / cancelled,
 * with its own external ID, error and retries. The runner never holds a DB transaction across a platform call.
 */
type Ctx = { tenantId: string; userId: string };
export const MAX_ATTEMPTS = 5;
export const TARGET_STATE_LABEL = {
  draft: '草稿', scheduled: '已排程', queued: '排隊中', publishing: '發布中', published: '已發布',
  retry_wait: '等待重試', failed: '失敗', cancelled: '已取消',
} as const;

const clean = (s: string, max: number) => {
  const t = String(s ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/<[^>]*>/g, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) throw new ProblemError('bad_request', '貼文內容不能空白');
  if (t.length > max) throw new ProblemError('bad_request', `貼文最多 ${max} 字（目前 ${t.length} 字）`);
  return t;
};
const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);
const MAX_LEN: Record<string, number> = { mock: 280 };

export function postHash(articleId: string, articleVersion: number, targets: Array<{ account_id: string; text: string }>): string {
  const t = [...targets].sort((a, b) => a.account_id.localeCompare(b.account_id)).map((x) => [x.account_id, x.text]);
  return createHash('sha256').update(JSON.stringify([articleId, articleVersion, t])).digest('hex');
}

// ── accounts ──
export interface SocialAccountRow { id: string; provider: string; display_name: string; state: string; mock_mode: MockMode | null }

export async function listSocialAccounts(q: Queryable): Promise<SocialAccountRow[]> {
  return (await q.query<{ id: string; provider: string; display_name: string; state: string; settings: Record<string, unknown> }>(
    `select id, provider, display_name, state, settings from social_accounts order by created_at`)).rows
    .map((r) => ({ id: r.id, provider: r.provider, display_name: r.display_name, state: r.state, mock_mode: r.provider === 'mock' ? (r.settings.mock_mode as MockMode) ?? 'ok' : null }));
}

/** Connects a MOCK channel account (no real platform, no credential). Real OAuth is blocked on platform approval. */
export async function connectMockAccount(q: Queryable, ctx: Ctx, name: string, mode: MockMode): Promise<string> {
  if (!(mode in MOCK_MODES)) throw new ProblemError('bad_request', 'unknown mock mode');
  const display = clean(name, 60).replace(/\n/g, ' ');
  const id = (await q.query<{ id: string }>(`insert into social_accounts (tenant_id, provider, display_name, settings) values ($1,'mock',$2,$3) returning id`,
    [ctx.tenantId, display, JSON.stringify({ mock_mode: mode })])).rows[0]!.id;
  await audit(q, ctx, 'social.account_connect', `social_accounts/${id}`);
  return id;
}

/** Revoking stops every pending delivery on this account at its next run (AC-06). */
export async function setSocialAccountState(q: Queryable, ctx: Ctx, accountId: string, state: 'active' | 'revoked'): Promise<void> {
  const r = await q.query(`update social_accounts set state = $2 where id = $1 returning 1`, [accountId, state]);
  if (!r.rows.length) throw new ProblemError('not_found', 'account not found');
  await audit(q, ctx, state === 'revoked' ? 'social.account_revoke' : 'social.account_reauthorize', `social_accounts/${accountId}`);
}

// ── posts ──
export interface SocialPostRow {
  id: string; article_id: string; article_title: string; article_version: number; status: string; version: number;
  approved: boolean; scheduled_at: string | null; timezone: string; updated_at: string;
  targets: Array<{ id: string; account_id: string; account_name: string; account_state: string; text: string; state: keyof typeof TARGET_STATE_LABEL;
    external_id: string | null; attempt: number; next_attempt_at: string | null; last_error: string | null; published_at: string | null }>;
}

export async function listSocialPosts(q: Queryable, limit = 50): Promise<SocialPostRow[]> {
  const posts = (await q.query<Omit<SocialPostRow, 'targets' | 'approved'> & { approved_hash: string | null; content_hash: string }>(
    `select p.id, p.article_id, v.title as article_title, p.article_version, p.status, p.version, p.approved_hash, p.content_hash,
            p.scheduled_at, p.timezone, p.updated_at
       from social_posts p join article_versions v on v.article_id = p.article_id and v.version = p.article_version
      order by p.updated_at desc limit $1`, [limit])).rows;
  const targets = (await q.query<SocialPostRow['targets'][number] & { post_id: string }>(
    `select t.post_id, t.id, t.account_id, a.display_name as account_name, a.state as account_state, t.text, t.state, t.external_id, t.attempt,
            t.next_attempt_at, t.last_error, t.published_at
       from social_targets t join social_accounts a on a.id = t.account_id where t.post_id = any($1::uuid[]) order by a.display_name`,
    [posts.map((p) => p.id)])).rows;
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);
  return posts.map(({ approved_hash, content_hash, ...p }) => ({
    ...p, approved: approved_hash === content_hash, scheduled_at: iso(p.scheduled_at), updated_at: new Date(p.updated_at).toISOString(),
    targets: targets.filter((t) => t.post_id === p.id).map(({ post_id: _p, ...t }) => ({ ...t, next_attempt_at: iso(t.next_attempt_at), published_at: iso(t.published_at) })),
  }));
}

/** Own published articles that can be shared. */
export async function shareableArticles(q: Queryable): Promise<Array<{ id: string; title: string; slug: string; version: number; url_path: string }>> {
  return (await q.query<{ id: string; title: string; slug: string; version: number; url_path: string }>(
    `select a.id, v.title, a.slug, a.published_version as version, '/journal/' || t.slug || '/' || a.slug as url_path
       from articles a join tenants t on t.id = a.tenant_id join article_versions v on v.article_id = a.id and v.version = a.published_version
      where a.tenant_id = app_tenant_id() and a.published_version is not null and a.status <> 'archived' and a.channel = 'journal'
      order by a.published_at desc limit 50`)).rows;
}

/** Creates a draft post from a published article for the given channel accounts (one target each). */
export async function createSocialPost(q: Queryable, ctx: Ctx, input: { articleId: string; targets: Array<{ accountId: string; text: string }> }): Promise<string> {
  const art = (await q.query<{ version: number }>(
    `select published_version as version from articles where id = $1 and tenant_id = app_tenant_id() and published_version is not null and channel = 'journal'`, [input.articleId])).rows[0];
  if (!art) throw new ProblemError('not_found', '只能分享自己已發布的文章');
  if (!input.targets.length) throw new ProblemError('bad_request', '請至少選一個渠道');
  const accounts = (await q.query<{ id: string; provider: string; state: string }>(`select id, provider, state from social_accounts where id = any($1::uuid[])`,
    [input.targets.map((t) => t.accountId)])).rows;
  const targets = input.targets.map((t) => {
    const a = accounts.find((x) => x.id === t.accountId);
    if (!a) throw new ProblemError('not_found', '找不到社群帳號');
    if (a.state !== 'active') throw new ProblemError('rule_violation', '帳號授權已失效，請先重新連結');
    return { account_id: a.id, text: clean(t.text, MAX_LEN[a.provider] ?? 280) };
  });
  if (new Set(targets.map((t) => t.account_id)).size !== targets.length) throw new ProblemError('bad_request', '同一個帳號只能選一次');
  const id = randomUUID();
  await q.query(`insert into social_posts (id, tenant_id, article_id, article_version, content_hash, created_by) values ($1,$2,$3,$4,$5,$6)`,
    [id, ctx.tenantId, input.articleId, art.version, postHash(input.articleId, art.version, targets), ctx.userId]);
  for (const t of targets) await q.query(`insert into social_targets (tenant_id, post_id, account_id, text) values ($1,$2,$3,$4)`, [ctx.tenantId, id, t.account_id, t.text]);
  await audit(q, ctx, 'social.post_create', `social_posts/${id}`);
  return id;
}

async function loadPost(q: Queryable, postId: string) {
  const p = (await q.query<{ id: string; article_id: string; article_version: number; status: string; version: number; content_hash: string; approved_hash: string | null }>(
    `select id, article_id, article_version, status, version, content_hash, approved_hash from social_posts where id = $1 for update`, [postId])).rows[0];
  if (!p) throw new ProblemError('not_found', 'post not found');
  return p;
}

/** Editing a channel's text sends the post back to draft (approval is bound to the content). */
export async function updateSocialTarget(q: Queryable, ctx: Ctx, postId: string, accountId: string, text: string): Promise<void> {
  const p = await loadPost(q, postId);
  if (p.status !== 'draft' && p.status !== 'approved') throw new ProblemError('conflict', '已排程的貼文要先取消才能修改');
  const acc = (await q.query<{ provider: string }>(`select provider from social_accounts where id = $1`, [accountId])).rows[0];
  if (!acc) throw new ProblemError('not_found', 'account not found');
  const r = await q.query(`update social_targets set text = $3, updated_at = now() where post_id = $1 and account_id = $2 returning 1`, [postId, accountId, clean(text, MAX_LEN[acc.provider] ?? 280)]);
  if (!r.rows.length) throw new ProblemError('not_found', 'target not found');
  const all = (await q.query<{ account_id: string; text: string }>(`select account_id, text from social_targets where post_id = $1`, [postId])).rows;
  await q.query(`update social_posts set status = 'draft', version = version + 1, content_hash = $2, approved_hash = null, approved_by = null, updated_at = now() where id = $1`,
    [postId, postHash(p.article_id, p.article_version, all)]);
  await audit(q, ctx, 'social.post_edit', `social_posts/${postId}`);
}

export async function approveSocialPost(q: Queryable, ctx: Ctx, postId: string, expectVersion: number): Promise<void> {
  const p = await loadPost(q, postId);
  if (p.status !== 'draft') throw new ProblemError('conflict', '只有草稿可以核准');
  if (p.version !== expectVersion) throw new ProblemError('conflict', '貼文已被修改，請重新整理後再核准');
  await q.query(`update social_posts set status = 'approved', approved_hash = content_hash, approved_by = $2, updated_at = now() where id = $1`, [postId, ctx.userId]);
  await audit(q, ctx, `social.post_approve@v${p.version}`, `social_posts/${postId}#${p.content_hash.slice(0, 12)}`);
}

/** Schedules an approved post. Stored in UTC with the IANA zone the editor used (SPEC §09). */
export async function scheduleSocialPost(q: Queryable, ctx: Ctx, postId: string, at: Date, timezone = 'Asia/Taipei', now = new Date()): Promise<void> {
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { throw new ProblemError('bad_request', '不認得的時區'); }
  const p = await loadPost(q, postId);
  if (p.status !== 'approved' || p.approved_hash !== p.content_hash) throw new ProblemError('rule_violation', '要先核准目前的內容才能排程');
  if (!(at.getTime() > now.getTime() + 60_000)) throw new ProblemError('bad_request', '排程時間要在 1 分鐘之後');
  await q.query(`update social_posts set status = 'scheduled', scheduled_at = $2, timezone = $3, updated_at = now() where id = $1`, [postId, at.toISOString(), timezone]);
  await q.query(`update social_targets set state = 'scheduled', updated_at = now() where post_id = $1 and state = 'draft'`, [postId]);
  await q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'social.publication_requested.v1',$4,$5)`,
    [randomUUID(), ctx.tenantId, postId, p.version, JSON.stringify({ post_id: postId, version: p.version })]);
  await audit(q, ctx, `social.post_schedule@v${p.version}`, `social_posts/${postId}`);
}

/** Cancels whatever has not gone out yet. A delivery already in flight is left to finish (it cannot be recalled). */
export async function cancelSocialPost(q: Queryable, ctx: Ctx, postId: string): Promise<void> {
  const p = await loadPost(q, postId);
  if (p.status === 'cancelled' || p.status === 'done') throw new ProblemError('conflict', '貼文已結束');
  await q.query(`update social_targets set state = 'cancelled', updated_at = now() where post_id = $1 and state in ('draft','scheduled','queued','retry_wait')`, [postId]);
  await q.query(`update social_posts set status = 'cancelled', updated_at = now() where id = $1`, [postId]);
  await audit(q, ctx, 'social.post_cancel', `social_posts/${postId}`);
}

// ── runner (owner connection) ──
export interface SocialRunResult { published: number; retrying: number; failed: number; checked: number }

/**
 * Publishes due targets. Three short transactions around each platform call: claim (publishing, attempt+1),
 * call the adapter outside any transaction, record the result. Unknown results are looked up before any retry.
 */
export async function runSocialPublishing(db: Db, adapters: Record<string, SocialAdapter>, now = new Date()): Promise<SocialRunResult> {
  const at = now.toISOString();
  const res: SocialRunResult = { published: 0, retrying: 0, failed: 0, checked: 0 };
  await db.query(
    `update social_targets t set state = 'queued', updated_at = now() from social_posts p
      where p.id = t.post_id and t.state = 'scheduled' and p.status = 'scheduled' and p.scheduled_at <= $1`, [at]);

  const claimed = await db.transaction(async (tx) => {
    const rows = (await tx.query<{ id: string; tenant_id: string; post_id: string; text: string; idempotency_key: string; attempt: number; outcome_unknown: boolean;
      account_id: string; provider: string; settings: Record<string, unknown>; account_state: string }>(
      `select t.id, t.tenant_id, t.post_id, t.text, t.idempotency_key, t.attempt, t.outcome_unknown, a.id as account_id, a.provider, a.settings, a.state as account_state
         from social_targets t join social_accounts a on a.id = t.account_id join tenants tn on tn.id = t.tenant_id
        where (t.state = 'queued' or (t.state in ('retry_wait','publishing') and t.next_attempt_at <= $1 and (t.state = 'retry_wait' or t.outcome_unknown)))
          and tn.status = 'active'
        order by t.updated_at limit 50 for update of t skip locked`, [at])).rows;
    const go: typeof rows = [];
    for (const r of rows) {
      if (r.account_state !== 'active') {
        await tx.query(`update social_targets set state = 'failed', last_error = '帳號授權已失效或被撤銷，貼文沒有送出', updated_at = now() where id = $1`, [r.id]);
        res.failed++;
        continue;
      }
      await tx.query(`update social_targets set state = 'publishing', attempt = attempt + 1, next_attempt_at = null, updated_at = now() where id = $1`, [r.id]);
      go.push({ ...r, attempt: r.attempt + 1 });
    }
    return go;
  });

  for (const t of claimed) {
    const adapter = adapters[t.provider];
    const account = { id: t.account_id, provider: t.provider, settings: t.settings };
    let outcome: { ok: string } | { fail: SocialAdapterError['failure'] };
    try {
      if (!adapter) throw new SocialAdapterError({ kind: 'rejected', detail: `沒有 ${t.provider} 的 adapter` });
      if (t.outcome_unknown) { // check first; never blindly re-post (SPEC §09)
        res.checked++;
        const found = await adapter.lookup({ account, idempotencyKey: t.idempotency_key });
        outcome = found ? { ok: found } : { ok: (await adapter.publish({ account, text: t.text, idempotencyKey: t.idempotency_key, attempt: t.attempt })).externalId };
      } else {
        outcome = { ok: (await adapter.publish({ account, text: t.text, idempotencyKey: t.idempotency_key, attempt: t.attempt })).externalId };
      }
    } catch (e) {
      outcome = { fail: e instanceof SocialAdapterError ? e.failure : { kind: 'unknown', detail: '未預期的錯誤' } };
    }
    await db.transaction(async (tx) => {
      if ('ok' in outcome) {
        await tx.query(`update social_targets set state = 'published', external_id = $2, outcome_unknown = false, last_error = null, published_at = $3, updated_at = now() where id = $1`,
          [t.id, outcome.ok, at]);
        res.published++;
        return;
      }
      const f = outcome.fail;
      const giveUp = t.attempt >= MAX_ATTEMPTS;
      if (f.kind === 'unauthorized') {
        await tx.query(`update social_accounts set state = 'reauth_required' where id = $1`, [t.account_id]);
        await tx.query(`update social_targets set state = 'failed', outcome_unknown = false, last_error = '平台回覆授權失效（401），請重新連結帳號後再排程', updated_at = now() where id = $1`, [t.id]);
        res.failed++;
      } else if (f.kind === 'rejected' || giveUp) {
        await tx.query(`update social_targets set state = 'failed', last_error = $2, updated_at = now() where id = $1`,
          [t.id, (giveUp ? `重試 ${MAX_ATTEMPTS} 次仍未成功` : `平台拒絕：${'detail' in f ? f.detail : ''}`).slice(0, 300)]);
        res.failed++;
      } else if (f.kind === 'rate_limited') {
        const wait = Math.max(1, Math.min(86_400, Math.round(f.retryAfterSec)));
        await tx.query(`update social_targets set state = 'retry_wait', next_attempt_at = $2, last_error = $3, updated_at = now() where id = $1`,
          [t.id, new Date(now.getTime() + wait * 1000).toISOString(), `平台限流（429），${wait} 秒後重試`]);
        res.retrying++;
      } else { // unknown: keep "publishing" and look it up next time
        await tx.query(`update social_targets set outcome_unknown = true, next_attempt_at = $2, last_error = $3, updated_at = now() where id = $1`,
          [t.id, new Date(now.getTime() + 60_000).toISOString(), `結果不明（${f.detail}），下次先向平台查詢`.slice(0, 300)]);
        res.retrying++;
      }
    });
  }

  // posts whose every target is finished are done; tell the workspace (IDs and counts only)
  const done = (await db.query<{ id: string; tenant_id: string; version: number; published: number; failed: number }>(
    `select p.id, p.tenant_id, p.version,
            count(*) filter (where t.state = 'published')::int as published, count(*) filter (where t.state = 'failed')::int as failed
       from social_posts p join social_targets t on t.post_id = p.id
      where p.status = 'scheduled'
      group by p.id having bool_and(t.state in ('published','failed','cancelled'))`)).rows;
  for (const d of done) {
    await db.transaction(async (tx) => {
      await tx.query(`update social_posts set status = 'done', updated_at = now() where id = $1 and status = 'scheduled'`, [d.id]);
      await tx.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'social.publication_completed.v1',$4,$5)`,
        [randomUUID(), d.tenant_id, d.id, d.version, JSON.stringify({ post_id: d.id, published: d.published, failed: d.failed })]);
    });
  }
  return res;
}
