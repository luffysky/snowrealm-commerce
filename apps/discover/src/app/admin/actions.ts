'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { importReport, type ImportResult } from '@sr/affiliate';
import { AffiliateImportRequest, ProblemError, zodErrors } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

export type ImportState =
  | { status: 'idle' }
  | { status: 'ok'; result: ImportResult }
  | { status: 'error'; message: string; errors?: Array<{ path: string; message: string }> };

export async function importAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  try {
    const ctx = await requireTenant('affiliate:import', String(form.get('workspace') ?? '') || undefined);
    const parsed = AffiliateImportRequest.safeParse({
      account_id: form.get('account_id'), period_start: form.get('period_start'),
      period_end: form.get('period_end'), report_csv: form.get('report_csv'),
    });
    if (!parsed.success) return { status: 'error', message: '欄位格式錯誤', errors: zodErrors(parsed.error) };
    const result = await withTenant(await getDb(), ctx, (q) => importReport(q, ctx.tenantId, parsed.data));
    revalidatePath(adminPath('/admin'));
    return { status: 'ok', result };
  } catch (e) {
    if (e instanceof ProblemError) return { status: 'error', message: e.message, ...(e.errors ? { errors: e.errors } : {}) };
    console.error(e);
    return { status: 'error', message: '匯入失敗，請稍後再試。' };
  }
}
