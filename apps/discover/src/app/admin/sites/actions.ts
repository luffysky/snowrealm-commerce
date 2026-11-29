'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { dispatchOutbox } from '@sr/core';
import { liftSuspension, reviewSite, suspendSite } from '@sr/sites';
import { OUTBOX_CONSUMERS } from '@/lib/outbox.ts';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Platform site governance: needs site:moderate on the official workspace. Audited in the module. */
export async function sitesDeskAction(form: FormData) {
  const op = str(form, 'op');
  const slug = str(form, 'slug');
  let msg = '', ok = '';
  try {
    const ctx = await requireTenant('site:moderate', OFFICIAL_TENANT_SLUG);
    const db = await getDb();
    if (op === 'suspend') {
      if (str(form, 'confirm') !== slug) throw new ProblemError('bad_request', '請輸入站點代稱確認暫停');
      await suspendSite(db, ctx.userId, slug, str(form, 'reason'));
      ok = `已暫停 ${slug}，公開頁立即下架`;
    } else if (op === 'approve' || op === 'reject') {
      await reviewSite(db, ctx.userId, slug, op, str(form, 'note'));
      ok = op === 'approve' ? `已核准 ${slug}，創作者可以發布` : `已退回 ${slug}`;
    } else if (op === 'lift') {
      await liftSuspension(db, ctx.userId, slug);
      ok = `已恢復 ${slug}（回到草稿，由創作者重新發布）`;
    } else throw new ProblemError('bad_request', 'unknown operation');
    // deliver the resulting notices now instead of waiting for the 5-minute cron (best effort; the cron retries)
    await dispatchOutbox(db, OUTBOX_CONSUMERS).catch((e) => console.error('[outbox] immediate dispatch failed', e));
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath('/admin/sites');
  redirect(`/admin/sites?${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent(ok)}`}`);
}
