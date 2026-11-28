'use client';

import { useActionState } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import { submitCommentAction, type CommentState } from '@/app/journal/actions.ts';

export function CommentForm({ articleId }: { articleId: string }) {
  const [state, action, pending] = useActionState<CommentState, FormData>(submitCommentAction, { status: 'idle' });
  if (state.status === 'sent') {
    return (
      <p className="notice ok" role="status">
        <CheckCircle2 size={16} style={{ display: 'inline', verticalAlign: '-3px' }} aria-hidden="true" /> 已送出，審核通過後就會顯示。謝謝你的分享！
      </p>
    );
  }
  const err = (path: string) => (state.status === 'error' ? state.errors?.find((e) => e.path === path)?.message : undefined);
  return (
    <form action={action} className="comment-form stack">
      <input type="hidden" name="article_id" value={articleId} />
      <div className="hp" aria-hidden="true"><label>網站<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <label>暱稱
        <input name="name" required maxLength={30} autoComplete="nickname" aria-invalid={!!err('name')} placeholder="會公開顯示" />
        {err('name') && <span className="field-err">{err('name')}</span>}
      </label>
      <label>留言
        <textarea name="body" required minLength={2} maxLength={1000} rows={4} aria-invalid={!!err('body')} placeholder="分享你的使用經驗或問題（純文字，最多 1000 字）" />
        {err('body') && <span className="field-err">{err('body')}</span>}
      </label>
      <div className="row spread">
        <span className="tiny muted">留言需經審核才會公開。不收 Email，也不保存 IP。</span>
        <button className="btn btn-ink btn-sm" type="submit" disabled={pending}><Send size={15} aria-hidden="true" />{pending ? '送出中…' : '送出留言'}</button>
      </div>
      {state.status === 'error' && <p className="notice err" role="alert">{state.message}</p>}
    </form>
  );
}
