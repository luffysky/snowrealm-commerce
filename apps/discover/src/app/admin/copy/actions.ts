'use server';

import { adminPath, adminRoot, adminReturnPath } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import {
  addCopyIdea, deleteCopyIdea, draftFromCopyIdea, addKnowledge, approveCopy, archiveCopyDraft, convertToPlatforms, createCopyDraft, deleteKnowledge, restoreCopyVersion, runCopyAi, saveBrandProfile,
  saveCopyVersion, type AiRequest, type AiResult,
} from '@sr/copy';
import { withTenant } from '@sr/db';
import { copyAiEnv } from '@/lib/copy.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const raw = (f: FormData, k: string) => String(f.get(k) ?? '');
const NEEDS: Record<string, string> = { approve: 'copy:approve', brand: 'copy:brand', knowledge_add: 'copy:brand', knowledge_delete: 'copy:brand' };

/** Form actions (work without JavaScript). Every write is audited in @sr/copy; the workspace comes from the membership. */
export async function copyAction(form: FormData) {
  const op = str(form, 'op');
  const ws = str(form, 'workspace');
  const id = str(form, 'id');
  let to = '', msg = '', ok = '';
  try {
    const ctx = await requireTenant(NEEDS[op] ?? 'copy:edit', ws || undefined);
    const db = await getDb();
    await withTenant(db, ctx, async (q) => {
      if (op === 'create') {
        const nid = await createCopyDraft(q, ctx, { kind: str(form, 'kind'), title: str(form, 'title') || '未命名文案', body: '' });
        to = `${adminRoot()}/copy/${nid}`;
      } else if (op === 'idea_add') {
        await addCopyIdea(q, ctx, str(form, 'title'), raw(form, 'body'));
        to = adminPath('/admin/copy/ideas'); ok = '已收藏靈感';
      } else if (op === 'idea_delete') {
        await deleteCopyIdea(q, ctx, id);
        to = adminPath('/admin/copy/ideas'); ok = '已移除靈感';
      } else if (op === 'idea_draft') {
        const nid = await draftFromCopyIdea(q, ctx, id, str(form, 'kind'));
        to = `${adminRoot()}/copy/${nid}`; ok = '已建立未核准草稿';
      } else if (op === 'create_ai') {
        const topic = str(form, 'topic');
        if (!topic) throw new ProblemError('bad_request', '請輸入商品、主題或想法');
        const kind = str(form, 'kind') || 'social';
        const nid = await createCopyDraft(q, ctx, { kind, title: Array.from(topic).slice(0, 60).join(''), body: '' });
        const out = await runCopyAi(q, ctx, { op: 'generate', draftId: nid, topic, instruction: topic, templateId: str(form, 'template') || undefined }, copyAiEnv());
        await saveCopyVersion(q, ctx, nid, { body: out.text, baseVersion: 1, origin: 'ai:generate', provider: out.provider, note: 'AI 草稿（未審核）' });
        to = `${adminRoot()}/copy/${nid}`;
        ok = out.provider === 'rules' ? '已用規則式產生草稿：有來源的事實已放入，其他段落請自己補上' : 'AI 草稿已產生，請檢查並修改';
      } else if (op === 'save') {
        await saveCopyVersion(q, ctx, id, { body: raw(form, 'body'), title: str(form, 'title'), baseVersion: Number(str(form, 'base')),
          origin: str(form, 'origin') || 'human', provider: str(form, 'provider') || null });
        to = `${adminRoot()}/copy/${id}`; ok = '已儲存新版本';
      } else if (op === 'restore') {
        const v = await restoreCopyVersion(q, ctx, id, Number(str(form, 'version')));
        to = `${adminRoot()}/copy/${id}`; ok = `已還原成新版本 v${v}`;
      } else if (op === 'approve') {
        await approveCopy(q, ctx, id, Number(str(form, 'version')));
        to = `${adminRoot()}/copy/${id}`; ok = '已核准這個版本';
      } else if (op === 'archive') {
        await archiveCopyDraft(q, ctx, id);
        to = adminPath('/admin/copy'); ok = '已封存';
      } else if (op === 'convert') {
        const platforms = form.getAll('platforms').map(String);
        if (!platforms.length) throw new ProblemError('bad_request', '請至少選一個平台');
        const kids = await convertToPlatforms(q, ctx, id, platforms, copyAiEnv());
        to = `${adminRoot()}/copy/${id}`; ok = `已建立 ${kids.length} 個平台草稿`;
      } else if (op === 'brand') {
        await saveBrandProfile(q, ctx, { voice: str(form, 'voice'), audience: str(form, 'audience'), positioning: str(form, 'positioning'),
          preferred_terms: str(form, 'preferred_terms'), banned_terms: str(form, 'banned_terms') });
        to = adminPath('/admin/copy/brand'); ok = '品牌設定已儲存';
      } else if (op === 'knowledge_add') {
        await addKnowledge(q, ctx, { kind: str(form, 'kind'), title: str(form, 'title'), body: raw(form, 'body'), source_label: str(form, 'source_label') || null });
        to = adminPath('/admin/copy/brand'); ok = '已加入知識庫';
      } else if (op === 'knowledge_delete') {
        await deleteKnowledge(q, ctx, id);
        to = adminPath('/admin/copy/brand'); ok = '已刪除';
      } else throw new ProblemError('bad_request', 'unknown operation');
    });
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  const back = adminReturnPath(to || str(form, 'back'), id ? `/admin/copy/${id}` : '/admin/copy');
  revalidatePath(adminPath('/admin/copy'));
  const qs = new URLSearchParams(ws ? { workspace: ws } : {});
  qs.set(msg ? 'error' : 'ok', msg || ok || '已更新');
  redirect(`${back}?${qs.toString()}`);
}

/** Called by the editor (JavaScript): returns the AI result to show; nothing is saved until the writer saves. */
export async function aiAssist(workspace: string, req: AiRequest): Promise<{ ok: true; result: AiResult } | { ok: false; error: string }> {
  try {
    const ctx = await requireTenant('copy:edit', workspace || undefined);
    const db = await getDb();
    const result = await withTenant(db, ctx, (q) => runCopyAi(q, ctx, req, copyAiEnv()));
    return { ok: true, result };
  } catch (e) {
    if (!(e instanceof ProblemError)) console.error(e);
    return { ok: false, error: e instanceof ProblemError ? e.message : 'AI 輔助失敗' };
  }
}
