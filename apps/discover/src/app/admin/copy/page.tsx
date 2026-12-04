
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { BookOpen, FileText, Mail, Megaphone, MessageSquareText, ShoppingBag, Sparkles, Video } from 'lucide-react';
import { COPY_KINDS, copyAiUsage, copyEntitlements, listCopyDrafts, PLATFORMS, templatesFor, type CopyKind } from '@sr/copy';
import { withTenant } from '@sr/db';
import { copyAiConfigured } from '@/lib/copy.ts';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { copyAction } from './actions.ts';
import { CopyNav, copyWorkspace, isWorkspace } from './workspace.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Copy Studio 文案工作台', robots: { index: false, follow: false } };

const ICON: Record<CopyKind, typeof ShoppingBag> = { product: ShoppingBag, blog: BookOpen, social: MessageSquareText, video: Video, ad: Megaphone, newsletter: Mail };
const STATUS = { draft: '草稿', approved: '已核准', archived: '已封存' } as const;

export default async function CopyHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ws = await copyWorkspace(sp.workspace, 'Copy Studio 文案工作台');
  if (!isWorkspace(ws)) return ws;
  const view = sp.view === 'drafts' ? 'drafts' : 'home';
  const { drafts, usage, templates } = await withTenant(await getDb(), { tenantId: ws.tenantId, userId: ws.userId }, async (q) => ({
    drafts: await listCopyDrafts(q, { status: sp.status, limit: view === 'drafts' ? 200 : 8 }), usage: await copyAiUsage(q), templates: templatesFor(await copyEntitlements(q)),
  }));
  const hidden = (extra: Record<string, string>) => <>{Object.entries({ workspace: ws.slug, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;
  const pct = usage.points_limit ? Math.min(100, Math.round((usage.points_used / usage.points_limit) * 100)) : 100;

  return (
    <div className="wrap page-pad copy-page">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws.slug}`}>Admin</Link> / Copy Studio</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <h1 style={{ margin: 0 }}>Copy Studio 文案工作台</h1>
        <span className="tiny muted">{ws.name}・方案 {usage.plan.toUpperCase()}（示範，未收費）</span>
      </div>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}
      <div className="copy-shell">
        <CopyNav ws={ws} active={view} />
        <div className="copy-main">
          {view === 'home' && (<>
            <section aria-labelledby="kinds-h">
              <h2 id="kinds-h">今天想創作什麼？</h2>
              <div className="copy-kinds">
                {(Object.keys(COPY_KINDS) as CopyKind[]).map((k) => {
                  const Icon = ICON[k];
                  return (
                    <form key={k} action={copyAction}>{hidden({ op: 'create', kind: k, title: `未命名的${COPY_KINDS[k]}` })}
                      <button type="submit" className="copy-kind"><Icon size={22} aria-hidden="true" /><span>{COPY_KINDS[k]}</span></button>
                    </form>
                  );
                })}
              </div>
            </section>

            <section className="copy-assistant" aria-labelledby="assist-h">
              <h2 id="assist-h"><Sparkles size={18} aria-hidden="true" /> AI 創作助手</h2>
              <p className="small" style={{ margin: 0 }}>輸入商品、主題或想法，產生一份可以修改的草稿。{copyAiConfigured() ? '' : '目前是規則式（免費）：只放入有來源的事實，其他段落會標成【待補】讓你自己寫。'}</p>
              <form action={copyAction} className="stack">{hidden({ op: 'create_ai' })}
                <label className="sr-only" htmlFor="topic">主題</label>
                <textarea id="topic" name="topic" rows={3} maxLength={500} required placeholder="例如：幫我寫一篇適合學生的平價筆電支架推薦文案" />
                <div className="mod-actions">
                  <select name="kind" aria-label="文案類型" defaultValue="product">{Object.entries(COPY_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                  <select name="template" aria-label="模板" defaultValue="">
                    <option value="">預設模板</option>
                    {templates.map((t) => <option key={t.id} value={t.id} disabled={t.locked}>{COPY_KINDS[t.kind]}・{t.label}{t.locked ? '（需要更高方案）' : ''}</option>)}
                  </select>
                  <button className="btn btn-ink btn-sm" type="submit"><Sparkles size={16} aria-hidden="true" />開始 AI 創作</button>
                </div>
              </form>
            </section>
          </>)}

          <section aria-labelledby="recent-h" style={{ marginTop: 'var(--sp-5)' }}>
            <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 id="recent-h" style={{ margin: 0 }}>{view === 'drafts' ? '我的草稿' : '最近編輯'}</h2>
              {view === 'drafts'
                ? <nav className="mod-actions" aria-label="狀態篩選">{[['', '進行中'], ['approved', '已核准'], ['archived', '已封存']].map(([k, v]) =>
                    <Link key={k} className={`btn btn-sm ${(sp.status ?? '') === k ? 'btn-ink' : 'btn-outline'}`} href={`${adminRoot()}/copy?workspace=${ws.slug}&view=drafts${k ? `&status=${k}` : ''}`}>{v}</Link>)}</nav>
                : <Link className="small" href={`${adminRoot()}/copy?workspace=${ws.slug}&view=drafts`}>全部草稿 →</Link>}
            </div>
            {drafts.length === 0 ? <div className="empty">還沒有文案。從上面選一種開始。</div> : (
              <ul className="copy-recent">
                {drafts.map((d) => (
                  <li key={d.id}>
                    <FileText size={18} aria-hidden="true" />
                    <span><Link href={`${adminRoot()}/copy/${d.id}?workspace=${ws.slug}`}><b>{d.title}</b></Link>
                      <span className="tiny muted">{COPY_KINDS[d.kind]}{d.platform ? `・${PLATFORMS[d.platform].label}` : ''}・{STATUS[d.status]}・v{d.current_version}・{when(d.updated_at)}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="copy-side" aria-label="AI 點數">
          <div className="panel box stack" style={{ gap: 8, padding: 16 }}>
            <b className="small">本月 AI 點數</b>
            <div className="lesson-progress-bar copy-meter" role="meter" aria-label="本月 AI 點數" aria-valuemin={0} aria-valuemax={usage.points_limit} aria-valuenow={usage.points_used}><span style={{ width: `${pct}%` }} /></div>
            <span className="small">{usage.points_used} / {usage.points_limit} 點{usage.seo_drafts ? `（含 SEO 草稿 ${usage.seo_drafts}）` : ''}</span>
            <span className="tiny muted">多平台轉換 {usage.converts_used} / {usage.converts_limit >= 100000 ? '不限' : usage.converts_limit} 次</span>
            <span className="tiny muted">Token：{usage.tokens_in ?? '—'} 輸入／{usage.tokens_out ?? '—'} 輸出・成本：{usage.cost_usd_micros === null ? (usage.cost_unknown_calls ? '未知（模型未回報價格）' : '—') : `US$${(usage.cost_usd_micros / 1e6).toFixed(4)}`}</span>
            <span className="tiny muted">規則式輔助不扣點數；點數用完時仍可使用規則式。</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
