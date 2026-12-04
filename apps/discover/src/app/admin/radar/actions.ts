'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import * as radar from '@sr/market-radar';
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
  revalidatePath(adminPath('/admin/radar'));
  revalidatePath('/calendar');
  redirect(`${adminRoot()}/radar?tab=${tab}&${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent(ok)}`}`);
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

// ── research: competitors, opportunities, experiments ──────────────────────
const num = (f: FormData, k: string) => Number(str(f, k));
const oppInput = (form: FormData) => ({
  title: str(form, 'title'), hypothesis: str(form, 'hypothesis'), market_id: 'TW', category_slug: str(form, 'category_slug') || null,
  evidence_refs: form.getAll('evidence').map(String), demand: num(form, 'demand'), fit: num(form, 'fit'), effort: num(form, 'effort'), risk: num(form, 'risk'),
  cost_note: str(form, 'cost_note'), affiliate_status: (str(form, 'affiliate_status') || 'unknown') as 'unknown' | 'pending' | 'approved' | 'not_needed',
});

export async function competitorAction(form: FormData) {
  const op = str(form, 'op');
  await run('competitors', op === 'tested' ? 'radar:manage' : 'radar:edit', async (ctx) => {
    const { markCompetitorTested, updateCompetitor, COMPETITOR_FIELDS } = radar;
    await withTenant(await getDb(), ctx, (q) => op === 'tested'
      ? markCompetitorTested(q, ctx, str(form, 'id'), str(form, 'evidence_url'))
      : updateCompetitor(q, ctx, str(form, 'id'), {
          ...Object.fromEntries(Object.keys(COMPETITOR_FIELDS).map((k) => [k, str(form, k)])), observed_on: str(form, 'observed_on'), evidence_url: str(form, 'evidence_url') || null,
        }));
  }, op === 'tested' ? '已標記為實測' : '已更新競品資料');
}

export async function opportunityAction(form: FormData) {
  const op = str(form, 'op');
  const perm = op === 'approve' || op === 'reject' ? 'radar:manage' : 'radar:edit';
  await run('opportunities', perm, async (ctx) => {
    const m = radar;
    const id = str(form, 'id');
    const v = num(form, 'version');
    await withTenant(await getDb(), ctx, async (q): Promise<unknown> =>
      op === 'create' ? m.createOpportunity(q, ctx, oppInput(form))
        : op === 'submit' ? m.submitOpportunity(q, ctx, id, v)
          : op === 'approve' ? m.approveOpportunity(q, ctx, id, v, str(form, 'note'))
            : m.rejectOpportunity(q, ctx, id, str(form, 'note')));
  }, { create: '已新增商機（草稿）', submit: '已送審', approve: '已核准（已通知下游，不會自動執行）', reject: '已退回' }[op] ?? '已處理');
}

export async function experimentAction(form: FormData) {
  const op = str(form, 'op');
  const perm = op === 'register' || op === 'close' ? 'radar:manage' : 'radar:edit';
  await run('experiments', perm, async (ctx) => {
    const m = radar;
    const id = str(form, 'id');
    const today = m.localDate('Asia/Taipei');
    await withTenant(await getDb(), ctx, async (q): Promise<unknown> =>
      op === 'create' ? m.createExperiment(q, ctx, {
          key: str(form, 'key'), hypothesis: str(form, 'hypothesis'), audience: str(form, 'audience'), market_id: 'TW',
          variants: str(form, 'variants').split(/[\n,，]/).map((s) => s.trim()).filter(Boolean), primary_metric: str(form, 'primary_metric'),
          min_sample_per_variant: num(form, 'min_sample'), starts_on: str(form, 'starts_on'), ends_on: str(form, 'ends_on'), stop_rule: str(form, 'stop_rule'),
          budget_minor: String(Math.max(0, Math.round(num(form, 'budget') || 0)) * 100), currency: 'TWD', opportunity_id: str(form, 'opportunity_id') || null,
        })
        : op === 'register' ? m.registerExperiment(q, ctx, id, today)
          : op === 'result' ? m.recordResult(q, ctx, id, { variant: str(form, 'variant'), sample_n: num(form, 'sample_n'), value: str(form, 'value'), ci_low: str(form, 'ci_low'), ci_high: str(form, 'ci_high') })
            : m.closeExperiment(q, ctx, id, { action: str(form, 'action') === 'complete' ? 'complete' : 'stop', conclusion: str(form, 'conclusion') as 'inconclusive', note: str(form, 'note'), today }));
  }, { create: '已建立實驗草稿', register: '已事前登記，計畫已鎖定', result: '已記錄結果', close: '實驗已結束' }[op] ?? '已處理');
}

export async function surveyAction(form: FormData) {
  const op = str(form, 'op');
  const id = str(form, 'id');
  const perm = op === 'open' || op === 'close' ? 'radar:manage' : 'radar:edit';
  let msg = '';
  let target = `${adminRoot()}/radar?tab=surveys${id ? `&survey=${id}` : ''}`;
  try {
    const ctx = await requireTenant(perm, OFFICIAL_TENANT_SLUG);
    await withTenant(await getDb(), ctx, async (q): Promise<unknown> => {
      if (op === 'create') {
        const r = await radar.createFromTemplate(q, ctx, { template: str(form, 'template'), key: str(form, 'key'), title: str(form, 'title') || undefined, target_responses: num(form, 'target'), market_id: 'TW' });
        target = `${adminRoot()}/radar?tab=surveys&survey=${r.id}`;
        return r;
      }
      if (op === 'open') {
        const closes = str(form, 'closes_on');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(closes)) throw new ProblemError('bad_request', '請選結束日');
        return radar.openSurvey(q, ctx, id, new Date(), new Date(`${closes}T23:59:59+08:00`));
      }
      if (op === 'close') return radar.closeSurvey(q, ctx, id);
      if (op === 'interview') {
        const answers: Record<string, unknown> = {};
        for (const k of new Set(form.keys())) if (/^[a-z]\d{1,2}$/.test(k) && str(form, k)) answers[k] = str(form, k);
        return radar.recordInterview(q, ctx, id, str(form, 'participant'), answers);
      }
      throw new ProblemError('bad_request', 'unknown operation');
    });
  } catch (e) {
    msg = message(e);
  }
  revalidatePath(adminPath('/admin/radar'));
  redirect(`${target}&${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent('已處理')}`}`);
}
