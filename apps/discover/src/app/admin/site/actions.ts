'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { cancelSiteSchedule, getOwnSite, publishSite, reorderSiteBlocks, restoreSiteVersion, saveSiteBlocks, saveSiteDraft, scheduleSitePublish, submitSiteForReview, unpublishSite, type SiteBlock, type SiteTheme } from '@sr/sites';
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
    if (op === 'save' || op === 'save_publish' || op === 'save_submit') {
      await withTenant(db, ctx, async (q) => {
        await saveSiteDraft(q, ctx, { slug: str(form, 'slug'), title: str(form, 'title'), tagline: str(form, 'tagline'), about: str(form, 'about'),
          theme: str(form, 'theme') as SiteTheme, seo_description: str(form, 'seo_description') });
        if (op === 'save_publish') await publishSite(q, ctx);
        if (op === 'save_submit') await submitSiteForReview(q, ctx);
      });
      ok = op === 'save_publish' ? '已儲存並發布' : op === 'save_submit' ? '已儲存並送審，平台審核通過後即可發布' : '草稿已儲存（尚未發布）';
    } else if (op === 'submit') {
      await withTenant(db, ctx, (q) => submitSiteForReview(q, ctx));
      ok = '已送審，平台審核通過後即可發布';
    } else if (op === 'block_order') {
      let order: unknown = null;
      try { order = (JSON.parse(str(form, 'order')) as string[]).map(Number); } catch { order = null; }
      await withTenant(db, ctx, (q) => reorderSiteBlocks(q, ctx, order, str(form, 'hash')));
      ok = '版面順序已更新（草稿）';
    } else if (op.startsWith('block_')) {
      await withTenant(db, ctx, async (q) => {
        const site = await getOwnSite(q);
        if (!site) throw new ProblemError('not_found', '請先建立品牌站');
        const blocks: SiteBlock[] = [...site.blocks];
        const i = Number(str(form, 'i'));
        const valid = Number.isInteger(i) && i >= 0 && i < blocks.length;
        if (op === 'block_up' && valid && i > 0) [blocks[i - 1], blocks[i]] = [blocks[i]!, blocks[i - 1]!];
        else if (op === 'block_down' && valid && i < blocks.length - 1) [blocks[i + 1], blocks[i]] = [blocks[i]!, blocks[i + 1]!];
        else if (op === 'block_remove' && valid) blocks.splice(i, 1);
        else if (op === 'block_add') {
          const type = str(form, 'type');
          const title = str(form, 'title').trim();
          const limit = Number(str(form, 'limit')) || undefined;
          if (type === 'product') blocks.push({ type: 'product', product_id: str(form, 'product_id'), ...(str(form, 'note').trim() ? { note: str(form, 'note').trim() } : {}) });
          else if (type === 'picks' || type === 'articles') blocks.push({ type, ...(title ? { title } : {}), ...(limit ? { limit } : {}) });
          else if (type === 'about') blocks.push({ type: 'about', ...(title ? { title } : {}) });
          else throw new ProblemError('bad_request', '請選擇區塊類型');
        } else throw new ProblemError('bad_request', '無法調整這個區塊');
        if (blocks.length === 0) throw new ProblemError('bad_request', '首頁至少要保留一個區塊');
        await saveSiteBlocks(q, ctx, blocks);
      });
      ok = '版面已更新（草稿）';
    } else if (op === 'restore') {
      const v = Number(str(form, 'version'));
      await withTenant(db, ctx, (q) => restoreSiteVersion(q, ctx, v));
      ok = `已把第 ${v} 版還原到草稿，確認後按「發布」才會公開`;
    } else if (op === 'publish') {
      await withTenant(db, ctx, (q) => publishSite(q, ctx));
      ok = '已發布';
    } else if (op === 'schedule') {
      // <input type="datetime-local"> has no zone: the form is labelled 台北時間 (UTC+8, no DST)
      const local = str(form, 'at');
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) throw new ProblemError('bad_request', '請選擇發布時間');
      const at = new Date(`${local}:00+08:00`);
      await withTenant(db, ctx, (q) => scheduleSitePublish(q, ctx, at));
      ok = '已排程，時間到時會發布目前的草稿';
    } else if (op === 'unschedule') {
      await withTenant(db, ctx, (q) => cancelSiteSchedule(q, ctx));
      ok = '已取消排程';
    } else if (op === 'unpublish') {
      await withTenant(db, ctx, (q) => unpublishSite(q, ctx));
      ok = '已下架，公開頁面不再顯示';
    } else throw new ProblemError('bad_request', 'unknown operation');
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/site'));
  const q = new URLSearchParams(ws ? { workspace: ws } : {});
  q.set(msg ? 'error' : 'ok', msg || ok);
  redirect(`${adminRoot()}/site?${q.toString()}`);
}
