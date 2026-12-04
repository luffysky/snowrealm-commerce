'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  activePreviewLinks, createPreviewLink, moderateComment, createSeries, revokePreviewLinks, setArticleSeries,
  createArticle, decideOfficialFeature, nominateForOfficial, parseDraftText, saveVersion, transition,
  type Action, type FeatureDecision,
} from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { dispatchNow } from '@/lib/outbox.ts';
import { requireTenant } from '@/lib/session.ts';

export type FormState = { status: 'idle' } | { status: 'error'; message: string; errors?: Array<{ path: string; message: string }> };

const str = (f: FormData, k: string) => String(f.get(k) ?? '');

function fail(e: unknown): FormState {
  if (e instanceof ProblemError) return { status: 'error', message: e.message, ...(e.errors ? { errors: e.errors } : {}) };
  console.error(e);
  return { status: 'error', message: '操作失敗，請稍後再試。' };
}

export async function saveArticleAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ws = str(form, 'workspace') || undefined;
  const id = str(form, 'id');
  let target = '';
  try {
    const ctx = await requireTenant('content:edit', ws);
    const blocks = parseDraftText(str(form, 'body_text'));
    const common = { title: str(form, 'title'), excerpt: str(form, 'excerpt'), blocks, category_slug: str(form, 'category_slug') || null };
    const db = await getDb();
    if (id) {
      await withTenant(db, ctx, (q) => saveVersion(q, ctx, id, { ...common, base_version: Number(str(form, 'base_version')) }));
      target = id;
    } else {
      const r = await withTenant(db, ctx, (q) => createArticle(q, ctx, {
        ...common, slug: str(form, 'slug'), hero_art: str(form, 'hero_art') || 'box', hero_accent: str(form, 'hero_accent') || '#62756B',
      }));
      target = r.id;
    }
  } catch (e) {
    return fail(e);
  }
  revalidatePath(adminPath('/admin/content'));
  redirect(`${adminRoot()}/content?workspace=${ws ?? ''}&edit=${target}&saved=${id ? 'version' : 'new'}`);
}

export async function transitionAction(form: FormData): Promise<void> {
  const ws = str(form, 'workspace') || undefined;
  let msg = '';
  try {
    const ctx = await requireTenant('content:edit', ws);
    const local = str(form, 'scheduled_at');
    const db = await getDb();
    await withTenant(db, ctx, (q) => transition(q, ctx, str(form, 'id'), str(form, 'action') as Action, {
      version: Number(str(form, 'version')),
      // datetime-local is wall-clock time in Taipei; store as UTC (SPEC §09: 以 UTC 保存、IANA 時區)
      ...(local ? { scheduled_at: new Date(`${local}:00+08:00`).toISOString() } : {}),
    }));
    await dispatchNow(db);
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath(adminPath('/admin/content'));
  redirect(`${adminRoot()}/content?workspace=${ws ?? ''}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}

/** Platform decision: only owners of the official workspace may review official recommendations. */
export async function featureAction(form: FormData): Promise<void> {
  let msg = '';
  try {
    const ctx = await requireTenant('content:publish', OFFICIAL_TENANT_SLUG);
    if (ctx.roleKey !== 'owner') throw new ProblemError('forbidden', '只有官方工作空間擁有者可審核官方推薦');
    const db = await getDb();
    const id = str(form, 'id');
    const decision = str(form, 'decision');
    if (decision === 'nominate') await nominateForOfficial(db, id);
    else await decideOfficialFeature(db, id, decision as FeatureDecision, ctx.userId, str(form, 'note') || undefined);
    await dispatchNow(db);
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath(adminPath('/admin/content'));
  revalidatePath('/journal');
  redirect(`${adminRoot()}/content?workspace=${OFFICIAL_TENANT_SLUG}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}

// ── series & preview links ───────────────────────────────────────────────

export async function createSeriesAction(form: FormData): Promise<void> {
  const ws = str(form, 'workspace') || undefined;
  let msg = '';
  try {
    const ctx = await requireTenant('content:edit', ws);
    await withTenant(await getDb(), ctx, (q) => createSeries(q, ctx, { slug: str(form, 'slug'), title: str(form, 'title'), description: str(form, 'description') }));
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath(adminPath('/admin/content'));
  redirect(`${adminRoot()}/content?workspace=${ws ?? ''}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}

export async function setSeriesAction(form: FormData): Promise<void> {
  const ws = str(form, 'workspace') || undefined;
  const id = str(form, 'id');
  let msg = '';
  try {
    const ctx = await requireTenant('content:edit', ws);
    const seriesId = str(form, 'series_id') || null;
    await withTenant(await getDb(), ctx, (q) => setArticleSeries(q, ctx, id, seriesId, seriesId ? Number(str(form, 'series_order')) : null));
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath(adminPath('/admin/content'));
  redirect(`${adminRoot()}/content?workspace=${ws ?? ''}&edit=${id}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}

/** Returns the raw token once; it is never stored or shown again (only its hash is kept). */
export async function previewLinkAction(workspace: string, articleId: string, revoke = false):
  Promise<{ ok: true; url?: string; expires_at?: string; active: number } | { ok: false; message: string }> {
  try {
    const ctx = await requireTenant('content:edit', workspace || undefined);
    return await withTenant(await getDb(), ctx, async (q) => {
      if (revoke) { await revokePreviewLinks(q, ctx, articleId); return { ok: true as const, active: await activePreviewLinks(q, articleId) }; }
      const r = await createPreviewLink(q, ctx, articleId, 48);
      return { ok: true as const, url: `/journal/preview/${r.token}`, expires_at: r.expires_at, active: await activePreviewLinks(q, articleId) };
    });
  } catch (e) {
    return { ok: false, message: e instanceof ProblemError ? e.message : '操作失敗' };
  }
}

// ── reader comments ──────────────────────────────────────────────────────

export async function moderateCommentAction(form: FormData): Promise<void> {
  const ws = str(form, 'workspace') || undefined;
  const tab = str(form, 'tab') || 'pending';
  let msg = '';
  try {
    const ctx = await requireTenant('content:publish', ws);
    const decision = str(form, 'decision') === 'approve' ? 'approve' : 'reject';
    await withTenant(await getDb(), ctx, (q) => moderateComment(q, ctx, str(form, 'id'), decision, str(form, 'reason') || undefined));
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath(adminPath('/admin/content/comments'));
  revalidatePath('/journal', 'layout');
  redirect(`${adminRoot()}/content/comments?workspace=${ws ?? ''}&tab=${tab}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}
