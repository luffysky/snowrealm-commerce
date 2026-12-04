'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { runRetention, updateRetentionPolicy } from '@sr/core';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Platform retention desk: needs retention:manage on the official workspace. Audited in the module. */
export async function retentionAction(form: FormData) {
  const op = str(form, 'op');
  let msg = '', ok = '';
  try {
    const ctx = await requireTenant('retention:manage', OFFICIAL_TENANT_SLUG);
    const db = await getDb();
    if (op === 'update') {
      await updateRetentionPolicy(db, ctx.userId, str(form, 'key'), Number(str(form, 'days')), form.get('enabled') === 'on');
      ok = '保存政策已更新';
    } else if (op === 'run') {
      if (str(form, 'confirm') !== 'RUN') throw new ProblemError('bad_request', '請輸入 RUN 確認立即清理');
      const r = await runRetention(db, { trigger: 'manual', actorId: ctx.userId });
      const total = Object.values(r.results).reduce((n, x) => n + (x?.deleted ?? 0), 0);
      ok = `清理完成，共刪除 ${total} 筆`;
    } else throw new ProblemError('bad_request', 'unknown operation');
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/retention'));
  redirect(`${adminRoot()}/retention?${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent(ok)}`}`);
}
