import { createHash } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Queryable, TenantContext } from '@sr/db';

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;

export interface PublicComment { id: string; author_name: string; body: string; created_at: string }
export interface ModerationComment extends PublicComment {
  article_id: string; article_slug: string; article_title: string; status: 'pending' | 'approved' | 'rejected';
  moderated_at: string | null; reject_reason: string | null;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g;
const clean = (s: string) => s.replace(CONTROL, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Salted, daily-rotating submitter key for rate limiting. Raw IPs are never stored and the same reader
 * can't be linked across days. `secret` comes from the server env.
 */
export function submitterHash(ip: string, secret: string, now = new Date()): string {
  return createHash('sha256').update(`${secret}|${now.toISOString().slice(0, 10)}|${ip}`).digest('hex');
}

/** Validates and normalises a reader comment. Plain text only; at most 2 links. */
export function validateComment(input: { name: string; body: string }): { name: string; body: string } {
  const name = clean(input.name).replace(/\s+/g, ' ');
  const body = clean(input.body);
  const errors: Array<{ path: string; message: string }> = [];
  if (name.length < 1 || name.length > 30) errors.push({ path: 'name', message: '暱稱需 1–30 字' });
  if (body.length < 2 || body.length > 1000) errors.push({ path: 'body', message: '留言需 2–1000 字' });
  if ((body.match(/https?:\/\/|www\./gi) ?? []).length > 2) errors.push({ path: 'body', message: '連結最多 2 個' });
  if (errors.length) throw new ProblemError('bad_request', '留言格式不正確', errors);
  return { name, body };
}

/** Anonymous submission. Always lands as `pending`; nothing is public until a moderator approves it. */
export async function submitComment(q: Queryable, input: { articleId: string; name: string; body: string; submitter: string }): Promise<{ id: string; status: 'pending' }> {
  const v = validateComment(input);
  try {
    const r = await q.query<{ id: string }>(`select submit_article_comment($1, $2, $3, $4) as id`, [input.articleId, v.name, v.body, input.submitter]);
    return { id: r.rows[0]!.id, status: 'pending' };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'P0002') throw new ProblemError('not_found', '這篇文章目前不開放留言');
    if (code === 'P0001') throw new ProblemError('rate_limited', '留言太頻繁，請稍後再試');
    if (code === '22023') throw new ProblemError('bad_request', 'missing submitter');
    throw e;
  }
}

export async function listApprovedComments(q: Queryable, articleId: string, limit = 50): Promise<PublicComment[]> {
  return (await q.query<PublicComment>(
    `select id, author_name, body, created_at from article_comments where article_id = $1 and status = 'approved'
      order by created_at asc limit $2`, [articleId, Math.min(limit, 200)])).rows;
}

/** Moderation queue for the current tenant (RLS scopes it). */
export async function listCommentsForModeration(q: Queryable, status: 'pending' | 'approved' | 'rejected' = 'pending', limit = 100): Promise<ModerationComment[]> {
  return (await q.query<ModerationComment>(
    `select c.id, c.article_id, a.slug as article_slug, v.title as article_title, c.author_name, c.body, c.status, c.created_at, c.moderated_at, c.reject_reason
       from article_comments c join articles a on a.id = c.article_id
       join article_versions v on v.article_id = a.id and v.version = coalesce(a.published_version, a.current_version)
      where c.tenant_id = app_tenant_id() and c.status = $1
      order by c.created_at ${status === 'pending' ? 'asc' : 'desc'} limit $2`, [status, Math.min(limit, 500)])).rows;
}

export async function pendingCommentCount(q: Queryable): Promise<number> {
  return (await q.query<{ n: number }>(`select count(*)::int as n from article_comments where tenant_id = app_tenant_id() and status = 'pending'`)).rows[0]?.n ?? 0;
}

/** Approve or reject. Needs content:publish (same bar as publishing). Audited. */
export async function moderateComment(q: Queryable, ctx: Ctx, commentId: string, decision: 'approve' | 'reject', reason?: string): Promise<void> {
  if (!ctx.permissions.has('content:publish')) throw new ProblemError('forbidden', 'missing permission content:publish');
  const status = decision === 'approve' ? 'approved' : 'rejected';
  const r = await q.query(
    `update article_comments set status = $2, moderated_by = $3, moderated_at = now(), reject_reason = $4
      where id = $1 and tenant_id = app_tenant_id() returning id`,
    [commentId, status, ctx.userId, decision === 'reject' ? (reason ?? '').trim().slice(0, 200) || null : null]);
  if (!r.rows.length) throw new ProblemError('not_found', 'comment not found');
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`,
    [ctx.tenantId, ctx.userId, `comment.${decision}`, `article_comments/${commentId}`]);
}
