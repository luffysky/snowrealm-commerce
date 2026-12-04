'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import {
  approveSocialPost, cancelSocialPost, connectMockAccount, createSocialPost, createSocialPostFromCopy, refreshSocialPost, retrySocialTarget, runSocialPublishing, scheduleSocialPost,
  setSocialAccountState, updateSocialTarget, type MockMode,
} from '@sr/social';
import { getDb } from '@/lib/db.ts';
import { dispatchNow } from '@/lib/outbox.ts';
import { requireTenant } from '@/lib/session.ts';
import { socialAdapters } from '@/lib/social.ts';
import { getVault } from '@/lib/vault.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const PUBLISH_OPS = new Set(['approve', 'schedule', 'cancel', 'run', 'retry']);

/** Studio actions: editing needs social:edit; approving, scheduling, cancelling and the dev run need social:publish. Audited in the module. */
export async function studioAction(form: FormData) {
  const op = str(form, 'op');
  const ws = str(form, 'workspace');
  let msg = '', ok = '';
  try {
    const ctx = await requireTenant(PUBLISH_OPS.has(op) ? 'social:publish' : 'social:edit', ws || undefined);
    const db = await getDb();
    const vault = await getVault().catch(() => undefined); // dev: local file vault; production fails closed until an adapter exists
    if (op === 'run') {
      if (process.env.NODE_ENV === 'production') throw new ProblemError('forbidden', '正式環境由排程執行');
      // dev only: jump the clock to the next due delivery so the flow can be tried without waiting
      const next = (await db.query<{ t: string | null }>(`select min(t) as t from (
        select p.scheduled_at as t from social_targets t join social_posts p on p.id = t.post_id where t.state = 'scheduled' and p.status = 'scheduled'
        union all select next_attempt_at from social_targets where state in ('retry_wait','publishing') and next_attempt_at is not null) x`)).rows[0]?.t;
      const now = new Date(Math.max(Date.now(), next ? new Date(next).getTime() : 0));
      const r = await runSocialPublishing(db, socialAdapters(db), now, vault);
      await dispatchNow(db);
      ok = `已執行：發布 ${r.published}、等待重試 ${r.retrying}、失敗 ${r.failed}、查詢 ${r.checked}、暫停 ${r.held}`;
    } else {
      await withTenant(db, ctx, async (q) => {
        const post = str(form, 'post');
        if (op === 'connect') await connectMockAccount(q, ctx, str(form, 'name'), str(form, 'mode') as MockMode, vault);
        else if (op === 'revoke' || op === 'reauthorize') await setSocialAccountState(q, ctx, str(form, 'account'), op === 'revoke' ? 'revoked' : 'active', vault);
        else if (op === 'create') {
          const accounts = form.getAll('accounts').map(String);
          await createSocialPost(q, ctx, { articleId: str(form, 'article'), targets: accounts.map((a) => ({ accountId: a, text: str(form, 'text') })) });
        } else if (op === 'create_copy') {
          await createSocialPostFromCopy(q, ctx, { copyDraftId: str(form, 'copy'), accountIds: form.getAll('accounts').map(String) });
        } else if (op === 'edit') await updateSocialTarget(q, ctx, post, str(form, 'account'), str(form, 'text'));
        else if (op === 'approve') await approveSocialPost(q, ctx, post, Number(str(form, 'version')));
        else if (op === 'schedule') {
          const local = str(form, 'at');
          if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) throw new ProblemError('bad_request', '請選擇發布時間');
          await scheduleSocialPost(q, ctx, post, new Date(`${local}:00+08:00`), 'Asia/Taipei'); // the form is labelled 台北時間 (UTC+8, no DST)
        } else if (op === 'cancel') await cancelSocialPost(q, ctx, post);
        else if (op === 'refresh') await refreshSocialPost(q, ctx, post);
        else if (op === 'retry') await retrySocialTarget(q, ctx, post, str(form, 'account'));
        else throw new ProblemError('bad_request', 'unknown operation');
      });
      ok = '已更新';
    }
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/studio'));
  const q = new URLSearchParams(ws ? { workspace: ws } : {});
  q.set(msg ? 'error' : 'ok', msg || ok);
  redirect(`${adminRoot()}/studio?${q.toString()}`);
}
