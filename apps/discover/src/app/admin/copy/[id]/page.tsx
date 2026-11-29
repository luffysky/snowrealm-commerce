import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { COPY_KINDS, getCopyDraft, PLATFORMS, reviewCopy, type CopyDraftRow } from '@sr/copy';
import { parseDraftText, type Block } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { ArticleBlocks } from '@/components/article/ArticleBlocks.tsx';
import { CopyEditor } from '@/components/copy/CopyEditor.tsx';
import { copyAiConfigured } from '@/lib/copy.ts';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { copyAction } from '../actions.ts';
import { CopyNav, copyWorkspace, isWorkspace } from '../workspace.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '編輯文案・Copy Studio', robots: { index: false, follow: false } };

const ORIGIN: Record<string, string> = { human: '手動', restore: '還原' };
const originLabel = (o: string) => ORIGIN[o] ?? (o.startsWith('ai:') ? `AI・${o.slice(3)}` : o);
const LEVEL = { pass: { Icon: CircleCheck, cls: 'ok', text: '通過' }, warn: { Icon: TriangleAlert, cls: 'warn', text: '請確認' }, block: { Icon: CircleAlert, cls: 'err', text: '必須修正' } } as const;

function preview(body: string): Block[] | null {
  try {
    const blocks = parseDraftText(body.replace(/^#\s.*$/gm, '').replace(/\*\*(.+?)\*\*/g, '$1'));
    return blocks.length ? blocks : null;
  } catch { return null; }
}

export default async function CopyDraftPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const ws = await copyWorkspace(sp.workspace, '編輯文案');
  if (!isWorkspace(ws)) return ws;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await withTenant(await getDb(), { tenantId: ws.tenantId, userId: ws.userId }, async (q) => {
    try {
      const d = await getCopyDraft(q, id);
      const children = (await q.query<Pick<CopyDraftRow, 'id' | 'title' | 'platform' | 'status'>>(
        `select id, title, platform, status from copy_drafts where parent_id = $1 and status <> 'archived' order by created_at`, [id])).rows;
      return { d, review: await reviewCopy(q, id), children };
    } catch (e) { if (e instanceof ProblemError && e.code === 'not_found') return null; throw e; }
  });
  if (!data) notFound();
  const { d, review, children } = data;
  const canApprove = ws.perms.has('copy:approve');
  const hidden = (extra: Record<string, string>) => <>{Object.entries({ workspace: ws.slug, id, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;
  const blocks = preview(d.body);

  return (
    <div className="wrap page-pad copy-page">
      <span className="tiny muted"><Link href={`/admin?workspace=${ws.slug}`}>Admin</Link> / <Link href={`/admin/copy?workspace=${ws.slug}`}>Copy Studio</Link> / 編輯</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <h1 style={{ margin: 0 }}>{d.title}</h1>
        <span className="tiny muted">{COPY_KINDS[d.kind]}{d.platform ? `・${PLATFORMS[d.platform].label}（${PLATFORMS[d.platform].style}）` : ''}・
          {d.status === 'approved' ? `已核准 v${d.approved_version}` : d.status === 'archived' ? '已封存' : '草稿'}</span>
      </div>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}
      {d.parent_id && <p className="small muted" style={{ marginTop: 8 }}>由 <Link href={`/admin/copy/${d.parent_id}?workspace=${ws.slug}`}><u>原始文案</u></Link> 轉換而來。</p>}

      <div className="copy-shell">
        <CopyNav ws={ws} active="drafts" />
        <div className="copy-main">
          <CopyEditor key={`${id}-${d.current_version}`} workspace={ws.slug} id={id} version={d.current_version} title={d.title} body={d.body}
            platform={d.platform} modelReady={copyAiConfigured()} />
          <details className="panel box copy-preview" style={{ marginTop: 16 }}>
            <summary><b className="small">預覽目前版本（v{d.current_version}）</b></summary>
            {blocks ? <div className="article-body"><ArticleBlocks blocks={blocks} products={new Map()} ownLinks={null} author={ws.name} /></div>
              : <p className="small" style={{ whiteSpace: 'pre-line' }}>{d.body || '（空白）'}</p>}
          </details>
        </div>

        <aside className="copy-side" aria-label="審查、版本與轉換">
          <section className="panel box stack copy-review" aria-labelledby="review-h">
            <h2 id="review-h" className="small" style={{ margin: 0 }}>內容審查（v{d.current_version}）</h2>
            <p className="tiny muted" style={{ margin: 0 }}>文案評分 {review.score.score}／100：{review.score.reasons.join('；')}</p>
            <ul className="copy-checks">
              {review.checks.map((c) => {
                const L = LEVEL[c.level];
                return <li key={c.id} className={`is-${L.cls}`}><L.Icon size={15} aria-hidden="true" /><span><b>{c.label}</b><span className="sr-only">：{L.text}</span><br /><span className="tiny">{c.detail}</span></span></li>;
              })}
            </ul>
            {d.status === 'approved' && d.approved_current ? <p className="notice ok small" style={{ margin: 0 }}>這個版本已核准（綁定內容）。修改後需要重新核准。</p>
              : canApprove ? (
                <form action={copyAction}>{hidden({ op: 'approve', version: String(d.current_version) })}
                  <button className="btn btn-ink btn-sm" type="submit" disabled={review.blocking > 0}>{review.blocking ? `還有 ${review.blocking} 個必須修正` : `核准 v${d.current_version}`}</button>
                </form>
              ) : <p className="tiny muted" style={{ margin: 0 }}>核准需要「核准文案」權限。</p>}
            <p className="tiny muted" style={{ margin: 0 }}>核准不會自動發布。社群發布請到 <Link href={`/admin/studio?workspace=${ws.slug}`}><u>Studio 社群排程</u></Link>。</p>
          </section>

          {d.status !== 'archived' && (
            <section className="panel box stack" aria-labelledby="convert-h" style={{ padding: 16, gap: 8 }}>
              <h2 id="convert-h" className="small" style={{ margin: 0 }}>一鍵轉換多平台文案</h2>
              <form action={copyAction} className="stack" style={{ gap: 8 }}>{hidden({ op: 'convert' })}
                <fieldset className="copy-platforms"><legend className="tiny muted">每個平台會建立一份新草稿（不會發布）</legend>
                  {Object.entries(PLATFORMS).map(([k, p]) => (
                    <label key={k} className="tiny"><input type="checkbox" name="platforms" value={k} /> {p.label}<span className="muted">・{p.style}</span></label>
                  ))}
                </fieldset>
                <button className="btn btn-outline btn-sm" type="submit">轉換成草稿</button>
              </form>
              {children.length > 0 && <ul className="tiny" style={{ margin: 0, paddingLeft: 18 }}>
                {children.map((c) => <li key={c.id}><Link href={`/admin/copy/${c.id}?workspace=${ws.slug}`}>{c.platform ? PLATFORMS[c.platform].label : c.title}</Link>{c.status === 'approved' ? '・已核准' : ''}</li>)}
              </ul>}
            </section>
          )}

          <section className="panel box stack" aria-labelledby="ver-h" style={{ padding: 16, gap: 8 }}>
            <h2 id="ver-h" className="small" style={{ margin: 0 }}>版本歷史</h2>
            <ol className="copy-versions">
              {d.versions.map((v) => (
                <li key={v.version}>
                  <span className="small"><b>v{v.version}</b>・{originLabel(v.origin)}{v.ai_provider ? `（${v.ai_provider === 'rules' ? '規則式' : v.ai_provider}）` : ''}・{v.chars} 字</span>
                  <span className="tiny muted">{when(v.created_at)}{v.note ? `・${v.note}` : ''}</span>
                  {v.version !== d.current_version && (
                    <span className="mod-actions">
                      <Link className="tiny" href={`/admin/copy/${id}/compare?workspace=${ws.slug}&a=${v.version}&b=${d.current_version}`}>和目前比較</Link>
                      {d.status !== 'archived' && <form action={copyAction}>{hidden({ op: 'restore', version: String(v.version) })}
                        <button className="btn btn-outline btn-sm" type="submit" aria-label={`還原 v${v.version}`}>還原</button></form>}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </section>

          <div className="mod-actions">
            <a className="btn btn-outline btn-sm" href={`/api/copy/drafts/${id}/export?workspace=${ws.slug}`}>下載 Markdown</a>
            {d.status !== 'archived' && <form action={copyAction}>{hidden({ op: 'archive' })}<button className="btn btn-outline btn-sm" type="submit">封存</button></form>}
          </div>
        </aside>
      </div>
    </div>
  );
}
