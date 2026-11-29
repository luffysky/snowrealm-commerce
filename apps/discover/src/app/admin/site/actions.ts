'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { publishSite, saveSiteDraft, unpublishSite, type SiteTheme } from '@sr/sites';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '');

/** Creator's own brand site. Needs site:manage in that workspace; every step is audited in the module. */
export async function siteAction(form: FormData) {
  const op = str(form, 'op');
  const ws = str(form, 'workspace');
  let msg = '', ok = '';
  try {
    const ctx = await requireTenant('site:manage', ws || undefined);
    const db = await getDb();
    if (op === 'save' || op === 'save_publish') {
      await withTenant(db, ctx, async (q) => {
        await saveSiteDraft(q, ctx, { slug: str(form, 'slug'), title: str(form, 'title'), tagline: str(form, 'tagline'), about: str(form, 'about'),
          theme: str(form, 'theme') as SiteTheme, seo_description: str(form, 'seo_description') });
        if (op === 'save_publish') await publishSite(q, ctx);
      });
      ok = op === 'save_publish' ? '已儲存並發布' : '草稿已儲存（尚未發布）';
    } else if (op === 'unpublish') {
      await withTenant(db, ctx, (q) => unpublishSite(q, ctx));
      ok = '已下架，公開頁面不再顯示';
    } else throw new ProblemError('bad_request', 'unknown operation');
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath('/admin/site');
  const q = new URLSearchParams(ws ? { workspace: ws } : {});
  q.set(msg ? 'error' : 'ok', msg || ok);
  redirect(`/admin/site?${q.toString()}`);
}
