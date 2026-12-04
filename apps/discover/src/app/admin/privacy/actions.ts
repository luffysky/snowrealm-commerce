'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { completeCorrection, executeDeletion, extendRequest, rejectRequest, startRequest } from '@sr/privacy';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Platform privacy desk: needs privacy:manage on the official workspace. Every step is audited in the module. */
export async function privacyDeskAction(form: FormData) {
  const op = str(form, 'op');
  let msg = '';
  try {
    const ctx = await requireTenant('privacy:manage', OFFICIAL_TENANT_SLUG);
    const db = await getDb();
    const id = str(form, 'id');
    if (op === 'start') await startRequest(db, ctx.userId, id);
    else if (op === 'extend') await extendRequest(db, ctx.userId, id, str(form, 'reason'));
    else if (op === 'reject') await rejectRequest(db, ctx.userId, id, str(form, 'reason'));
    else if (op === 'correct') await completeCorrection(db, ctx.userId, id, str(form, 'note'));
    else if (op === 'delete') {
      if (str(form, 'confirm') !== id.slice(0, 8)) throw new ProblemError('bad_request', '請輸入請求編號前 8 碼確認刪除');
      await executeDeletion(db, ctx.userId, id);
    } else throw new ProblemError('bad_request', 'unknown operation');
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/privacy'));
  redirect(`${adminRoot()}/privacy?${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent('已處理')}`}`);
}
