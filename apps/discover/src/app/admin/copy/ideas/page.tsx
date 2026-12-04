
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { COPY_KINDS, listCopyIdeas } from '@sr/copy';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { copyAction } from '../actions.ts';
import { CopyNav, copyWorkspace, isWorkspace } from '../workspace.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '靈感收藏・Copy Studio', robots: { index: false, follow: false } };

export default async function IdeasPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ws = await copyWorkspace(sp.workspace, '靈感收藏');
  if (!isWorkspace(ws)) return ws;
  const ideas = await withTenant(await getDb(), { tenantId: ws.tenantId, userId: ws.userId }, listCopyIdeas);
  const hidden = (op: string, id?: string) => <><input type="hidden" name="workspace" value={ws.slug}/><input type="hidden" name="op" value={op}/><input type="hidden" name="back" value={adminPath("/admin/copy/ideas")}/>{id && <input type="hidden" name="id" value={id}/>}</>;
  return <div className="wrap page-pad copy-page">
    <span className="tiny muted"><Link href={`${adminRoot()}/copy?workspace=${ws.slug}`}>Copy Studio</Link> / 靈感收藏</span>
    <h1>靈感收藏</h1>
    <p className="small muted">保存工作空間的創作想法。收藏不會公開，也不會自動送到 AI 或發布。</p>
    {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
    {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
    <div className="copy-shell"><CopyNav ws={ws} active="ideas"/>
      <main className="copy-main stack">
        <section className="panel box stack" aria-labelledby="idea-add-h">
          <h2 id="idea-add-h">新增靈感</h2>
          <form action={copyAction} className="stack">{hidden('idea_add')}
            <label>標題<input name="title" required maxLength={120}/></label>
            <label>內容<textarea name="body" required maxLength={4000} rows={5}/></label>
            <button type="submit" className="btn btn-ink">收藏靈感</button>
          </form>
        </section>
        <section aria-labelledby="idea-list-h"><h2 id="idea-list-h">我的工作空間收藏</h2>
          {ideas.length === 0 ? <p className="empty">尚無收藏。</p> : <div className="stack">{ideas.map(idea => <article key={idea.id} className="panel box stack">
            <h3>{idea.title}</h3><span className="tiny muted">{when(idea.created_at)}</span>
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{idea.body}</p>
            <form action={copyAction} className="mod-actions">{hidden('idea_draft', idea.id)}
              <label>文案類型<select name="kind">{Object.entries(COPY_KINDS).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <button type="submit" className="btn btn-ink btn-sm">建立草稿</button>
            </form>
            <form action={copyAction}>{hidden('idea_delete', idea.id)}<button type="submit" className="btn btn-outline btn-sm" aria-label={`移除靈感：${idea.title}`}>移除收藏</button></form>
          </article>)}</div>}
        </section>
      </main>
    </div>
  </div>;
}
