'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { dispatchOutbox, replayOutboxEvent } from '@sr/core';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { OUTBOX_CONSUMERS } from '@/lib/outbox.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Platform event desk: needs outbox:manage on the official workspace. Replays are audited in the module. */
export async function outboxDeskAction(form: FormData) {
  const op = str(form, 'op');
  const tab = ['dead', 'pending', 'sent'].includes(str(form, 'tab')) ? str(form, 'tab') : 'dead';
  let msg = '', ok = '已處理';
  try {
    const ctx = await requireTenant('outbox:manage', OFFICIAL_TENANT_SLUG);
    const db = await getDb();
    if (op === 'replay') {
      const version = Number(str(form, 'version'));
      if (!Number.isInteger(version)) throw new ProblemError('bad_request', '缺少事件版本');
      await replayOutboxEvent(db, ctx.userId, str(form, 'id'), { expectedVersion: version, allowSuperseded: str(form, 'stale') === 'yes' });
      ok = '已排回佇列，下一次派送時送出';
    } else if (op === 'run') {
      const r = await dispatchOutbox(db, OUTBOX_CONSUMERS);
      ok = `已派送：處理 ${r.claimed} 筆，送出 ${r.sent}、稍後重試 ${r.retried}、移入失敗佇列 ${r.dead}`;
    } else throw new ProblemError('bad_request', 'unknown operation');
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/outbox'));
  redirect(`${adminRoot()}/outbox?tab=${tab}&${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent(ok)}`}`);
}
