
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { copyEntitlements, getBrandProfile, KNOWLEDGE_KINDS, listKnowledge } from '@sr/copy';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { copyAction } from '../actions.ts';
import { CopyNav, copyWorkspace, isWorkspace } from '../workspace.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '品牌與知識庫・Copy Studio', robots: { index: false, follow: false } };

/** The workspace's own brand voice and private knowledge base. Used only for this workspace's AI assistance, never shared. */
export default async function BrandPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ws = await copyWorkspace(sp.workspace, '品牌與知識庫');
  if (!isWorkspace(ws)) return ws;
  const { brand, items, limit } = await withTenant(await getDb(), { tenantId: ws.tenantId, userId: ws.userId }, async (q) => ({
    brand: await getBrandProfile(q), items: await listKnowledge(q), limit: (await copyEntitlements(q)).values['copy.knowledge_items'] ?? 0,
  }));
  const canEdit = ws.perms.has('copy:brand');
  const hidden = (extra: Record<string, string>) => <>{Object.entries({ workspace: ws.slug, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;
  return (
    <div className="wrap page-pad copy-page">
      <span className="tiny muted"><Link href={`${adminRoot()}/copy?workspace=${ws.slug}`}>Copy Studio</Link> / 品牌與知識庫</span>
      <h1 style={{ margin: 0 }}>品牌語氣與知識庫</h1>
      <p className="small muted" style={{ marginTop: 6 }}>這些設定只用在「{ws.name}」自己的 AI 輔助，不會和其他創作者共用，也不會用來訓練模型。</p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
      <div className="copy-shell">
        <CopyNav ws={ws} active="brand" />
        <div className="copy-main">
          <section className="panel box stack" aria-labelledby="brand-h" style={{ padding: 16 }}>
            <h2 id="brand-h" style={{ margin: 0 }}>品牌語氣</h2>
            <form action={copyAction} className="stack">{hidden({ op: 'brand' })}
              <fieldset disabled={!canEdit} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
                <label className="stack" style={{ gap: 4 }}><b className="small">語氣與寫作風格</b><textarea name="voice" rows={2} maxLength={500} defaultValue={brand.voice} /></label>
                <label className="stack" style={{ gap: 4 }}><b className="small">目標受眾</b><input name="audience" maxLength={300} defaultValue={brand.audience} /></label>
                <label className="stack" style={{ gap: 4 }}><b className="small">商品與品牌定位</b><input name="positioning" maxLength={300} defaultValue={brand.positioning} /></label>
                <label className="stack" style={{ gap: 4 }}><b className="small">常用詞彙（用頓號或逗號分隔）</b><input name="preferred_terms" defaultValue={brand.preferred_terms.join('、')} /></label>
                <label className="stack" style={{ gap: 4 }}><b className="small">禁止用語（審查時會擋下）</b><input name="banned_terms" defaultValue={brand.banned_terms.join('、')} /></label>
                <button className="btn btn-ink btn-sm" type="submit" style={{ justifySelf: 'start' }}>儲存品牌設定</button>
              </fieldset>
            </form>
            {!canEdit && <p className="tiny muted" style={{ margin: 0 }}>修改需要「管理品牌語氣與知識庫」權限。</p>}
          </section>

          <section className="stack" aria-labelledby="kb-h" style={{ marginTop: 'var(--sp-5)' }}>
            <h2 id="kb-h" style={{ margin: 0 }}>私人知識庫 <span className="tiny muted">（{items.length} / {limit}）</span></h2>
            <p className="small muted" style={{ margin: 0 }}>「可引用的事實」一定要寫來源；AI 與審查只承認這裡和本站商品資料中的數字。</p>
            {canEdit && (
              <form action={copyAction} className="panel box stack" style={{ padding: 16 }}>{hidden({ op: 'knowledge_add' })}
                <div className="mod-actions">
                  <select name="kind" aria-label="類型">{Object.entries(KNOWLEDGE_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                  <input name="title" required maxLength={80} placeholder="標題" aria-label="標題" style={{ flex: '1 1 200px' }} />
                </div>
                <textarea name="body" required rows={3} maxLength={4000} placeholder="內容" aria-label="內容" />
                <input name="source_label" maxLength={120} placeholder="來源（例如：官方規格表 2026-11）" aria-label="來源" />
                <button className="btn btn-outline btn-sm" type="submit" style={{ justifySelf: 'start' }}>加入知識庫</button>
              </form>
            )}
            {items.length === 0 ? <div className="empty">知識庫是空的。</div> : (
              <ul className="mod-list">
                {items.map((k) => (
                  <li key={k.id} className="panel box mod-item">
                    <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <span><b>{k.title}</b>・{KNOWLEDGE_KINDS[k.kind]}{k.source_label ? `・來源：${k.source_label}` : ''}</span>
                      {canEdit && <form action={copyAction}>{hidden({ op: 'knowledge_delete', id: k.id, back: adminPath('/admin/copy/brand') })}
                        <button className="btn btn-outline btn-sm" type="submit" aria-label={`刪除：${k.title}`}>刪除</button></form>}
                    </div>
                    <p className="small" style={{ margin: 0, whiteSpace: 'pre-line' }}>{k.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
