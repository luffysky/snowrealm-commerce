'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { addCalendarEvent, recordObservation, reviewCalendarEvent, reviewObservation, reviewSourceLicense, type LicenseStatus } from '@sr/market-radar';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const on = (f: FormData, k: string) => f.get(k) === 'on';

function message(e: unknown): string {
  if (e instanceof ProblemError) return e.errors?.length ? `${e.message}：${e.errors.map((x) => x.message).join('、')}` : e.message;
  console.error(e);
  return '操作失敗';
}

async function run(tab: string, permission: string, fn: (ctx: Awaited<ReturnType<typeof requireTenant>>) => Promise<unknown>, ok: string) {
  let msg = '';
  try {
    const ctx = await requireTenant(permission, OFFICIAL_TENANT_SLUG);
    await fn(ctx); // each fn opens its own tenant-scoped transaction
  } catch (e) {
    msg = message(e);
  }
  revalidatePath('/admin/radar');
  revalidatePath('/calendar');
  redirect(`/admin/radar?tab=${tab}&${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent(ok)}`}`);
}

export async function reviewSourceAction(form: FormData) {
  await run('sources', 'radar:manage', async (ctx) => {
    await withTenant(await getDb(), ctx, (q) => reviewSourceLicense(q, ctx, str(form, 'id'), {
      license_status: str(form, 'license_status') as LicenseStatus,
      allow_internal: on(form, 'allow_internal'), allow_public_display: on(form, 'allow_public_display'), allow_derived: on(form, 'allow_derived'),
      show_prices: on(form, 'show_prices'), show_reviews: on(form, 'show_reviews'), show_rankings: on(form, 'show_rankings'),
      terms_url: str(form, 'terms_url') || null, next_review_at: str(form, 'next_review_at'), notes: str(form, 'notes') || undefined,
    }));
  }, '已更新來源授權');
}

export async function recordObservationAction(form: FormData) {
  await run('observations', 'radar:edit', async (ctx) => {
    const sample = str(form, 'sample_size');
    await withTenant(await getDb(), ctx, (q) => recordObservation(q, ctx, {
      source_id: str(form, 'source_id'), market_id: str(form, 'market_id') || 'TW', category_slug: str(form, 'category_slug') || null,
      metric: str(form, 'metric'), value: str(form, 'value'), unit: str(form, 'unit'), sample_size: sample ? Number(sample) : null,
      denominator: str(form, 'denominator') || null, period_start: str(form, 'period_start'), period_end: str(form, 'period_end'),
      region: str(form, 'region'), method: str(form, 'method'), evidence_url: str(form, 'evidence_url') || null,
    }));
  }, '已新增觀測（草稿，待驗證）');
}

export async function reviewObservationAction(form: FormData) {
  await run('observations', 'radar:manage', async (ctx) => {
    await withTenant(await getDb(), ctx, (q) => reviewObservation(q, ctx, str(form, 'id'), str(form, 'decision') === 'verify' ? 'verify' : 'reject', str(form, 'note')));
  }, str(form, 'decision') === 'verify' ? '已驗證' : '已退回');
}

export async function addEventAction(form: FormData) {
  await run('calendar', 'radar:edit', async (ctx) => {
    const starts = str(form, 'starts_on');
    await withTenant(await getDb(), ctx, (q) => addCalendarEvent(q, ctx, {
      market_id: str(form, 'market_id') || 'TW', slug: str(form, 'slug'), name: str(form, 'name'), kind: str(form, 'kind'),
      starts_on: starts, ends_on: str(form, 'ends_on') || starts, timezone: str(form, 'timezone') || 'Asia/Taipei', notes: str(form, 'notes'),
      themes: str(form, 'themes').split(',').map((t) => t.trim()).filter(Boolean),
    }));
  }, '已新增候選日期');
}

export async function reviewEventAction(form: FormData) {
  const action = str(form, 'action');
  await run('calendar', 'radar:manage', async (ctx) => {
    const id = str(form, 'id');
    await withTenant(await getDb(), ctx, (q) => reviewCalendarEvent(q, ctx, id,
      action === 'confirm' ? { action, source_url: str(form, 'source_url') }
        : action === 'cancel' ? { action, note: str(form, 'note') }
          : { action: 'reschedule', starts_on: str(form, 'starts_on'), ends_on: str(form, 'ends_on') || str(form, 'starts_on') }));
  }, action === 'confirm' ? '已確認日期（已通知 Studio，不會自動發布）' : action === 'cancel' ? '已取消' : '已改期，回到候選');
}
