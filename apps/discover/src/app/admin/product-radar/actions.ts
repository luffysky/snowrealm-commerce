'use server';

import { adminPath, adminRoot, adminReturnPath } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import {
  addFxSnapshot, ADJUSTMENT_REASONS, CONVERSION_STATUS, importConversions, parseConversionCsv, rollbackConversionImport,
  addToWatchlist, clearScoreInput, setOfferFacts, createSchedule, deleteSchedule, runScheduledSearches, setScheduleStatus, createSearchJob, createWatchlist, deleteWatchlist, draftCopyFromOffers, importOfferCsv, parseOfferCsv, planQuery,
  removeFromWatchlist, rollbackImport, setScoreInput, updateWatchlistItem,
} from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { radarAdapters } from '@/lib/product-radar.ts';
import { dispatchNow } from '@/lib/outbox.ts';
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
  revalidatePath(adminPath('/admin/product-radar'));
  redirect(`${adminRoot()}/product-radar?${qs.toString()}`);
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
      revalidatePath(adminPath('/admin/product-radar'));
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
  revalidatePath(adminPath('/admin/product-radar'));
  redirect(`${adminRoot()}/product-radar/import?${qs.toString()}`);
}

/** One sentence → a checkable plan → the search runs with it; the plan is shown above the results. */
export async function radarPlan(form: FormData) {
  const ws = str(form, 'workspace');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  try {
    const ctx = await requireTenant('radar:search', ws || undefined);
    const plan = planQuery(str(form, 'sentence'));
    qs.set('plan', plan.notes.join('；'));
    if (!plan.keywords) throw new ProblemError('bad_request', '看不出要找的商品，請補上商品或類別');
    const job = await withTenant(await getDb(), ctx, (q) => createSearchJob(q, ctx, {
      market: plan.market, keywords: plan.keywords, providers: ['mock_tw'], minCommissionRate: plan.minCommissionRate, includeUnknownCommission: true,
    }, str(form, 'key'), radarAdapters()));
    qs.set('job', job.job_id); qs.set('q', plan.keywords);
    if (plan.minCommissionRate !== null) qs.set('min', String(Math.round(plan.minCommissionRate * 1000) / 10));
    if (plan.maxPrice !== null) qs.set('max', String(plan.maxPrice));
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '搜尋失敗');
    if (!(e instanceof ProblemError)) console.error(e);
  }
  redirect(`${adminRoot()}/product-radar?${qs.toString()}`);
}

/** Batch actions on the selected offers: add to a (new or existing) watchlist, or hand them to Copy Studio. */
export async function radarBulk(form: FormData) {
  const ws = str(form, 'workspace');
  const back = adminReturnPath(str(form, 'back'), '/admin/product-radar');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  const offers = form.getAll('offers').map(String);
  let to = back;
  try {
    if (str(form, 'op') === 'draft') {
      const ctx = await requireTenant('copy:edit', ws || undefined);
      const ids = await withTenant(await getDb(), ctx, (q) => draftCopyFromOffers(q, ctx, offers));
      qs.set('ok', `已在 Copy Studio 建立 ${ids.length} 份商品文案草稿`);
      to = ids.length === 1 ? `${adminRoot()}/copy/${ids[0]}` : adminPath('/admin/copy');
    } else {
      const ctx = await requireTenant('radar:write', ws || undefined);
      const tags = str(form, 'tags').split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
      const n = await withTenant(await getDb(), ctx, async (q) => {
        const name = str(form, 'new_list');
        const listId = name ? await createWatchlist(q, ctx, name) : str(form, 'list');
        if (!listId) throw new ProblemError('bad_request', '請選擇清單或輸入新清單名稱');
        return addToWatchlist(q, ctx, listId, offers, tags);
      });
      qs.set('ok', `已加入 ${n} 筆到候選清單`);
      to = adminPath('/admin/product-radar/watchlists');
    }
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '操作失敗');
    if (!(e instanceof ProblemError)) console.error(e);
    to = back;
  }
  revalidatePath(adminPath('/admin/product-radar'));
  redirect(`${to}?${qs.toString()}`);
}

/** Watchlist page actions. */
export async function watchlistAction(form: FormData) {
  const ws = str(form, 'workspace');
  const op = str(form, 'op');
  const list = str(form, 'list'), offer = str(form, 'offer');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  let to = adminPath('/admin/product-radar/watchlists');
  try {
    if (op === 'draft') {
      const ctx = await requireTenant('copy:edit', ws || undefined);
      const ids = await withTenant(await getDb(), ctx, (q) => draftCopyFromOffers(q, ctx, form.getAll('offers').map(String)));
      qs.set('ok', `已在 Copy Studio 建立 ${ids.length} 份商品文案草稿`);
      if (ids.length === 1) to = `${adminRoot()}/copy/${ids[0]}`;
    } else {
      const ctx = await requireTenant('radar:write', ws || undefined);
      await withTenant(await getDb(), ctx, async (q) => {
        if (op === 'create') await createWatchlist(q, ctx, str(form, 'name'));
        else if (op === 'delete') await deleteWatchlist(q, ctx, list);
        else if (op === 'edit') await updateWatchlistItem(q, ctx, list, offer, str(form, 'tags').split(/[,，、]/).map((x) => x.trim()).filter(Boolean), str(form, 'note'));
        else if (op === 'remove') await removeFromWatchlist(q, ctx, list, offer);
        else if (op === 'input') {
          const factor = str(form, 'factor') as 'demand' | 'competition';
          if (str(form, 'value') === '') await clearScoreInput(q, ctx, offer, factor);
          else await setScoreInput(q, ctx, offer, factor, Number(str(form, 'value')), str(form, 'evidence'));
        } else throw new ProblemError('bad_request', 'unknown operation');
      });
      qs.set('ok', '已更新');
    }
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '操作失敗');
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/product-radar/watchlists'));
  redirect(`${to}?${qs.toString()}`);
}

/** Detail page: the member records shipping and commission evidence (unknown stays empty, never 0). */
export async function offerFactsAction(form: FormData) {
  const ws = str(form, 'workspace');
  const id = str(form, 'offer');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  try {
    const ctx = await requireTenant('radar:write', ws || undefined);
    await withTenant(await getDb(), ctx, (q) => setOfferFacts(q, ctx, id, {
      shipping: str(form, 'shipping'), evidenceUrl: str(form, 'evidence_url'), checkedAt: str(form, 'checked_at'), validUntil: str(form, 'valid_until'),
    }));
    qs.set('ok', '已更新運費與佣金證據');
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '更新失敗');
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(`${adminRoot()}/product-radar/offers/${id}`);
  redirect(`${adminRoot()}/product-radar/offers/${encodeURIComponent(id)}?${qs.toString()}`);
}

/** PR-UI-05 scheduled searches: managing needs radar:write; the dev-only run jumps the clock to the next due schedule. */
export async function scheduleAction(form: FormData) {
  const ws = str(form, 'workspace');
  const op = str(form, 'op');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  try {
    const ctx = await requireTenant('radar:write', ws || undefined);
    const db = await getDb();
    if (op === 'run') {
      if (process.env.NODE_ENV === 'production') throw new ProblemError('forbidden', '正式環境由排程執行');
      const next = (await db.query<{ t: string | null }>(`select min(next_run_at) as t from pr_scheduled_searches where status = 'active'`)).rows[0]?.t;
      const now = new Date(Math.max(Date.now(), next ? new Date(next).getTime() : 0));
      const r = await runScheduledSearches(db, radarAdapters(), now);
      await dispatchNow(db);
      qs.set('ok', `已執行 ${r.claimed} 個到期的定時搜尋：完成 ${r.succeeded}、額度已滿 ${r.rate_limited}、今日次數已滿 ${r.budget_exceeded}、失敗 ${r.failed}、自動暫停 ${r.paused}`);
    } else {
      await withTenant(db, ctx, async (q) => {
        const id = str(form, 'schedule');
        if (op === 'create') {
          const min = str(form, 'min');
          await createSchedule(q, ctx, { name: str(form, 'name'), cadence: str(form, 'cadence'), query: {
            market: str(form, 'market') || 'TW', keywords: str(form, 'keywords'), providers: form.getAll('providers').map(String),
            minCommissionRate: min ? Number(min) / 100 : null, includeUnknownCommission: form.get('unknown') === 'on' } });
          qs.set('ok', '已建立定時搜尋，第一次會在 5 分鐘後執行');
        } else if (op === 'pause' || op === 'resume') {
          await setScheduleStatus(q, ctx, id, op === 'resume');
          qs.set('ok', op === 'resume' ? '已恢復，5 分鐘後執行' : '已暫停');
        } else if (op === 'delete') {
          await deleteSchedule(q, ctx, id);
          qs.set('ok', '已刪除');
        } else throw new ProblemError('bad_request', 'unknown operation');
      });
    }
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '操作失敗');
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/product-radar/schedules'));
  redirect(`${adminRoot()}/product-radar/schedules?${qs.toString()}`);
}

export type ConversionImportState = { step: 'idle' } | { step: 'preview'; provider: string; text: string; total: number; lines: number; adjustments: number;
  rejected: Array<{ line: number; reason: string }>; sample: string[] } | { step: 'done'; message: string } | { step: 'error'; message: string; provider?: string; text?: string };

/** PR-009 conversion report: preview validates without writing; commit parses again on the server; all-or-nothing. */
export async function conversionImport(_prev: ConversionImportState, form: FormData): Promise<ConversionImportState> {
  const ws = str(form, 'workspace');
  const provider = str(form, 'provider');
  let text = String(form.get('csv') ?? '');
  const file = form.get('file');
  if (file instanceof File && file.size > 0) {
    if (file.size > 512 * 1024) return { step: 'error', message: '檔案超過 512 KB', provider };
    text = await file.text();
  }
  try {
    const ctx = await requireTenant('radar:write', ws || undefined);
    if (str(form, 'op') === 'commit') {
      const r = await withTenant(await getDb(), ctx, (q) => importConversions(q, ctx, provider, text));
      revalidatePath(adminPath('/admin/product-radar/performance'));
      return { step: 'done', message: `已匯入：新增 ${r.inserted} 筆、狀態更新 ${r.updated} 筆、重複略過 ${r.duplicates} 筆、調整 ${r.adjusted} 筆` };
    }
    const pv = parseConversionCsv(text);
    return { step: 'preview', provider, text, total: pv.total, lines: pv.valid.filter((v) => v.kind === 'line').length, adjustments: pv.valid.filter((v) => v.kind === 'adjustment').length,
      rejected: pv.rejected, sample: pv.valid.slice(0, 5).map((v) => v.kind === 'line'
        ? `訂單 ${v.order_id}#${v.line_id}｜${v.currency} ${v.amount}（最小單位）｜佣金 ${v.commission === null ? '未知' : v.commission.toString()}｜${CONVERSION_STATUS[v.status]}`
        : `調整 ${v.adjustment_id}（訂單 ${v.order_id}）｜${ADJUSTMENT_REASONS[v.reason]}｜${v.currency} ${v.delta}（最小單位）`) };
  } catch (e) {
    if (!(e instanceof ProblemError)) console.error(e);
    return { step: 'error', message: e instanceof ProblemError ? e.message : '匯入失敗', provider, text };
  }
}

/** Rollback of the latest conversion import, and FX snapshots. */
export async function performanceAction(form: FormData) {
  const ws = str(form, 'workspace');
  const op = str(form, 'op');
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  try {
    const ctx = await requireTenant('radar:write', ws || undefined);
    await withTenant(await getDb(), ctx, async (q) => {
      if (op === 'rollback') {
        const r = await rollbackConversionImport(q, ctx, str(form, 'id'));
        qs.set('ok', `已回滾：移除 ${r.removed} 筆、還原狀態 ${r.restored} 筆`);
      } else if (op === 'fx') {
        await addFxSnapshot(q, ctx, { from: str(form, 'fx_from'), to: str(form, 'fx_to') || 'TWD', rate: str(form, 'rate'), source: str(form, 'source'),
          sourceUrl: str(form, 'source_url') || null, observedAt: str(form, 'observed_at') ? `${str(form, 'observed_at')}:00+08:00` : '' });
        qs.set('ok', '已記錄匯率');
      } else throw new ProblemError('bad_request', 'unknown operation');
    });
  } catch (e) {
    qs.set('error', e instanceof ProblemError ? e.message : '操作失敗');
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/product-radar/performance'));
  redirect(`${adminRoot()}/product-radar/performance?${qs.toString()}`);
}
