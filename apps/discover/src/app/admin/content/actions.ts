'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  createArticle, decideOfficialFeature, nominateForOfficial, parseDraftText, saveVersion, transition,
  type Action, type FeatureDecision,
} from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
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
  revalidatePath('/admin/content');
  redirect(`/admin/content?workspace=${ws ?? ''}&edit=${target}&saved=${id ? 'version' : 'new'}`);
}

export async function transitionAction(form: FormData): Promise<void> {
  const ws = str(form, 'workspace') || undefined;
  let msg = '';
  try {
    const ctx = await requireTenant('content:edit', ws);
    const local = str(form, 'scheduled_at');
    await withTenant(await getDb(), ctx, (q) => transition(q, ctx, str(form, 'id'), str(form, 'action') as Action, {
      version: Number(str(form, 'version')),
      // datetime-local is wall-clock time in Taipei; store as UTC (SPEC §09: 以 UTC 保存、IANA 時區)
      ...(local ? { scheduled_at: new Date(`${local}:00+08:00`).toISOString() } : {}),
    }));
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath('/admin/content');
  redirect(`/admin/content?workspace=${ws ?? ''}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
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
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
  }
  revalidatePath('/admin/content');
  revalidatePath('/journal');
  redirect(`/admin/content?workspace=${OFFICIAL_TENANT_SLUG}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}
