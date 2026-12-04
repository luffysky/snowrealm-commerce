'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import {
  AI_MONTHLY_LIMIT, aiUsageThisMonth, assertResource, buildSourceFacts, generateDraft, publishEntry, recordAiUsage,
  saveEntry, unpublishEntry, type Check, type SeoFields,
} from '@sr/seo';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

type Fail = { ok: false; message: string; errors?: Array<{ path: string; message: string }> };
const fail = (e: unknown): Fail => {
  if (e instanceof ProblemError) return { ok: false, message: e.message, ...(e.errors ? { errors: e.errors } : {}) };
  console.error(e);
  return { ok: false, message: '操作失敗，請稍後再試。' };
};

function pathFor(type: string, key: string) {
  return type === 'product' ? `/products/${key}` : type === 'category' ? '/search' : type === 'home' ? '/' : '/journal';
}

/** AI-assisted draft. Fills the editor only; nothing is saved or published (autonomy L1). */
export async function aiDraftAction(type: string, key: string, prefer: 'auto' | 'rules'):
  Promise<{ ok: true; fields: SeoFields; provider: string; warnings: string[]; used: number; limit: number } | Fail> {
  try {
    assertResource(type, key);
    const ctx = await requireTenant('content:edit', OFFICIAL_TENANT_SLUG);
    const db = await getDb();
    return await withTenant(db, ctx, async (q) => {
      const used = await aiUsageThisMonth(q);
      const viaModel = prefer !== 'rules' && !!process.env.AI_GATEWAY_API_KEY && !!process.env.AI_SEO_MODEL;
      if (viaModel && used >= AI_MONTHLY_LIMIT) throw new ProblemError('rate_limited', `本月 AI 草稿額度 ${AI_MONTHLY_LIMIT} 次已用完，可改用規則式草稿`);
      const src = await buildSourceFacts(q, type, key);
      const r = await generateDraft(src, { apiKey: process.env.AI_GATEWAY_API_KEY, model: process.env.AI_SEO_MODEL, prefer });
      if (viaModel) await recordAiUsage(q, ctx, `seo/${type}/${key}`, r.provider);
      return { ok: true as const, ...r, used: used + (viaModel ? 1 : 0), limit: AI_MONTHLY_LIMIT };
    });
  } catch (e) {
    return fail(e);
  }
}

export async function saveSeoAction(type: string, key: string, baseVersion: number, fields: SeoFields, aiProvider: string | null):
  Promise<{ ok: true; version: number; checks: Check[] } | Fail> {
  try {
    assertResource(type, key);
    const ctx = await requireTenant('content:edit', OFFICIAL_TENANT_SLUG);
    const r = await withTenant(await getDb(), ctx, (q) => saveEntry(q, ctx, { type, key, base_version: baseVersion, fields, ai_provider: aiProvider }));
    revalidatePath(adminPath('/admin/seo'));
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}

export async function publishSeoAction(type: string, key: string, version: number, unpublish = false): Promise<{ ok: true } | Fail> {
  try {
    assertResource(type, key);
    const ctx = await requireTenant('content:publish', OFFICIAL_TENANT_SLUG);
    await withTenant(await getDb(), ctx, (q) => (unpublish ? unpublishEntry(q, ctx, type, key) : publishEntry(q, ctx, type, key, version)));
    revalidatePath(adminPath('/admin/seo'));
    revalidatePath(pathFor(type, key));
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
