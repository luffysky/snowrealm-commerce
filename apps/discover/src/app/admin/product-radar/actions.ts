'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { createSearchJob, importOfferCsv, parseOfferCsv, rollbackImport } from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { radarAdapters } from '@/lib/product-radar.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Search form (works without JavaScript). The idempotency key is rendered with the form, so a resubmit reuses the job. */
export async function radarSearch(form: FormData) {
  const ws = str(form, 'workspace');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  try {
    const ctx = await requireTenant('radar:search', ws || undefined);
    const min = str(form, 'min');
    const job = await withTenant(await getDb(), ctx, (q) => createSearchJob(q, ctx, {
      market: str(form, 'market') || 'TW', keywords: str(form, 'keywords'), providers: form.getAll('providers').map(String),
      minCommissionRate: min ? Number(min) / 100 : null, includeUnknownCommission: form.get('unknown') === 'on',
    }, str(form, 'key'), radarAdapters()));
    qs.set('job', job.job_id); qs.set('q', str(form, 'keywords'));
    if (min) qs.set('min', min);
    if (form.get('unknown') !== 'on') qs.set('unknown', 'off');
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '搜尋失敗');
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath('/admin/product-radar');
  redirect(`/admin/product-radar?${qs.toString()}`);
}

export type ImportState = { step: 'idle' } | { step: 'preview'; provider: string; text: string; total: number; valid: number; rejected: Array<{ line: number; reason: string }>; sample: string[] }
  | { step: 'done'; message: string } | { step: 'error'; message: string; provider?: string; text?: string };

/** CSV import: "預覽" validates without writing; "確認匯入" parses again on the server and writes. */
export async function radarImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ws = str(form, 'workspace');
  const provider = str(form, 'provider');
  let text = String(form.get('csv') ?? '');
  const file = form.get('file');
  if (file instanceof File && file.size > 0) {
    if (file.size > 512 * 1024) return { step: 'error', message: '檔案超過 512 KB', provider };
    text = await file.text();
  }
  try {
    if (str(form, 'op') === 'commit') {
      const ctx = await requireTenant('radar:write', ws || undefined);
      const r = await withTenant(await getDb(), ctx, (q) => importOfferCsv(q, ctx, provider, text));
      revalidatePath('/admin/product-radar');
      return { step: 'done', message: `已匯入 ${r.imported} 筆、重複略過 ${r.duplicates} 筆、拒絕 ${r.rejected} 筆` };
    }
    await requireTenant('radar:write', ws || undefined);
    const pv = parseOfferCsv(text);
    return { step: 'preview', provider, text, total: pv.total, valid: pv.valid.length, rejected: pv.rejected,
      sample: pv.valid.slice(0, 5).map((r) => `${r.provider_item_id}｜${r.title}｜${r.price_minor === null ? '價格未知' : `${r.currency} ${r.price_minor}（最小單位）`}｜佣金 ${r.commission_rate === null ? '未知' : `${Math.round(r.commission_rate * 1000) / 10}%`}`) };
  } catch (e) {
    if (!(e instanceof ProblemError)) console.error(e);
    return { step: 'error', message: e instanceof ProblemError ? e.message : '匯入失敗', provider, text };
  }
}

export async function radarRollback(form: FormData) {
  const ws = str(form, 'workspace');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  try {
    const ctx = await requireTenant('radar:write', ws || undefined);
    const n = await withTenant(await getDb(), ctx, (q) => rollbackImport(q, ctx, str(form, 'id')));
    qs.set('ok', `已回滾，移除 ${n} 筆`);
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '回滾失敗');
  }
  revalidatePath('/admin/product-radar');
  redirect(`/admin/product-radar/import?${qs.toString()}`);
}
