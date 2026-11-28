'use server';

import { headers } from 'next/headers';
import { submitComment, submitterHash } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { getDb } from '@/lib/db.ts';

export type CommentState =
  | { status: 'idle' }
  | { status: 'sent' }
  | { status: 'error'; message: string; errors?: Array<{ path: string; message: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function salt(): string {
  const s = process.env.COMMENT_SALT;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === 'production') throw new ProblemError('unavailable', 'comments are not configured');
  return 'dev-only-comment-salt';
}

/** Anonymous reader comment. Always pending until a moderator approves; no email or IP is stored. */
export async function submitCommentAction(_prev: CommentState, form: FormData): Promise<CommentState> {
  const h = await headers();
  const origin = h.get('origin');
  const host = h.get('host');
  if (origin && host && new URL(origin).host !== host) return { status: 'error', message: '請從本站送出留言。' };
  // honeypot: real readers never see or fill this field
  if (String(form.get('website') ?? '')) return { status: 'sent' };
  const articleId = String(form.get('article_id') ?? '');
  if (!UUID.test(articleId)) return { status: 'error', message: '找不到文章。' };
  try {
    const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
    await withPublic(await getDb(), (q) => submitComment(q, {
      articleId, name: String(form.get('name') ?? ''), body: String(form.get('body') ?? ''), submitter: submitterHash(ip, salt()),
    }));
    return { status: 'sent' };
  } catch (e) {
    if (e instanceof ProblemError) return { status: 'error', message: e.message, ...(e.errors ? { errors: e.errors } : {}) };
    console.error(e);
    return { status: 'error', message: '送出失敗，請稍後再試。' };
  }
}
