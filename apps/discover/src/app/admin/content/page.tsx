
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { listCategories } from '@sr/catalog';
import { allowedActions, blocksToDraftText, getArticleForEdit, listSeries, pendingCommentCount, listTenantArticles, type Action, type ArticleStatus } from '@sr/content';
import { withTenant, withUser } from '@sr/db';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { createSeriesAction, featureAction, setSeriesAction, transitionAction } from './actions.ts';
import { PreviewLink } from './PreviewLink.tsx';
import { ArticleForm } from './ArticleForm.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '內容管理' };

const STATUS: Record<ArticleStatus, string> = {
  draft: '草稿', review: '審核中', approved: '已核准', scheduled: '已排程', published: '已發布', archived: '已封存',
};
const ACTION_LABEL: Record<Action, string> = {
  submit: '送審', reject: '退回草稿', approve: '核准', publish: '立即發布', schedule: '排程發布', unschedule: '取消排程', archive: '封存',
};
const FEATURE: Record<string, string> = { candidate: '候選', reviewed: '已初審', featured: '官方推薦中', rejected: '未通過' };

export default async function ContentAdmin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  if (!session) return <div className="wrap page-pad"><h1>內容管理</h1><p className="notice">請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以開發用合成身分登入。</p></div>;
  const m = (sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0];
  if (!m) return <div className="wrap page-pad"><h1>內容管理</h1><p className="notice">你沒有任何工作空間的權限。</p></div>;

  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  const ctx = { tenantId: m.tenant_id, userId: session.user.id };
  const { articles, editing, categories, series, previews, pendingComments } = await withTenant(db, ctx, async (q) => {
    const ed = sp.edit ? await getArticleForEdit(q, sp.edit).catch(() => null) : null;
    const previews = new Map((await q.query<{ article_id: string; n: number }>(
      `select article_id, count(*)::int as n from article_preview_tokens where revoked_at is null and expires_at > now() group by article_id`)).rows.map((r) => [r.article_id, r.n]));
    return { articles: await listTenantArticles(q), editing: ed, categories: await listCategories(q), series: await listSeries(q), previews, pendingComments: await pendingCommentCount(q) };
  });
  const isPlatform = m.tenant_slug === OFFICIAL_TENANT_SLUG && m.role_key === 'owner';
  // platform review queue: published creator articles and their official-feature status (owner connection; platform decision)
  const queue = isPlatform ? (await db.query<{ id: string; slug: string; title: string; tenant_name: string; tenant_slug: string; feature: string | null }>(
    `select a.id, a.slug, v.title, t.name as tenant_name, t.slug as tenant_slug, f.status as feature
       from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version
       join tenants t on t.id = a.tenant_id left join official_features f on f.article_id = a.id
      where t.kind = 'creator' and a.published_version is not null and a.status <> 'archived'
      order by a.published_at desc`)).rows : [];

  return (
    <div className="wrap page-pad">
      <div className="row spread">
        <div>
          <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / 內容管理・{m.tenant_name}・角色 {m.role_key}</span>
          <h1 style={{ margin: 0 }}>內容管理</h1>
        </div>
        <div className="row small">
          {session.memberships.length > 1 && session.memberships.map((x) => (
            <Link key={x.tenant_slug} href={`${adminRoot()}/content?workspace=${x.tenant_slug}`} className="chip" aria-current={x.tenant_slug === m.tenant_slug}>{x.tenant_name}</Link>
          ))}
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/content/comments?workspace=${m.tenant_slug}`}>留言審核{pendingComments > 0 && <span className="badge-count">{pendingComments}</span>}</Link>
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/content?workspace=${m.tenant_slug}`}>＋ 新增文章</Link>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>流程：草稿 → 送審 → 核准 → 排程／發布 → 封存。核准綁定內容雜湊，核准後再修改需重新審核。發布與「官方推薦」是兩件事。</p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.saved && <p className="notice ok" style={{ marginTop: 12 }}>{sp.saved === 'new' ? '已建立草稿（v1）。' : '已儲存新版本，狀態回到草稿。'}</p>}

      <section className="section" style={{ paddingTop: 20 }}>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>文章</th><th>狀態</th><th>版本</th><th>時間</th><th>官方推薦</th><th>操作</th></tr></thead>
            <tbody>
              {articles.map((a) => {
                const actions = allowedActions(a.status, perms);
                return (
                  <tr key={a.id}>
                    <td><b>{a.title}</b><br /><span className="tiny muted mono">/{a.slug}</span>
                      {a.published_version && <> · <Link className="tiny" href={`/journal/${m.tenant_slug}/${a.slug}`}><u>查看公開版</u></Link></>}</td>
                    <td><span className={`badge ${a.status === 'published' ? 'ok' : a.status === 'review' || a.status === 'scheduled' ? 'warn' : ''}`}>{STATUS[a.status]}</span></td>
                    <td className="small">v{a.current_version}{a.published_version && a.published_version !== a.current_version ? <><br /><span className="muted">公開中 v{a.published_version}</span></> : null}</td>
                    <td className="small">{a.status === 'scheduled' && a.scheduled_at ? `排程 ${when(a.scheduled_at)}` : a.published_at ? `發布 ${when(a.published_at)}` : `更新 ${when(a.updated_at)}`}</td>
                    <td className="small">{a.feature_status ? FEATURE[a.feature_status] : '—'}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        {a.status !== 'archived' && <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/content?workspace=${m.tenant_slug}&edit=${a.id}`}>編輯</Link>}
                        {actions.map((act) => (
                          <form key={act} action={transitionAction} className="row" style={{ gap: 4 }}>
                            <input type="hidden" name="workspace" value={m.tenant_slug} />
                            <input type="hidden" name="id" value={a.id} />
                            <input type="hidden" name="version" value={a.current_version} />
                            <input type="hidden" name="action" value={act} />
                            {act === 'schedule' && <input type="datetime-local" name="scheduled_at" required aria-label="排程時間（台北）" className="dt" />}
                            <button className={`btn btn-sm ${act === 'publish' || act === 'approve' ? 'btn-ink' : 'btn-outline'}`} type="submit">{ACTION_LABEL[act]}</button>
                          </form>
                        ))}
                      </div>
                      {a.status !== 'archived' && perms.has('content:edit') && <PreviewLink workspace={m.tenant_slug} articleId={a.id} active={previews.get(a.id) ?? 0} />}
                    </td>
                  </tr>
                );
              })}
              {articles.length === 0 && <tr><td colSpan={6} className="muted">還沒有文章。</td></tr>}
            </tbody>
          </table>
        </div>
        {!perms.has('content:publish') && <p className="tiny muted" style={{ marginTop: 8 }}>你的角色可以撰寫與送審，但核准與發布需要 content:publish 權限。</p>}
      </section>

      <section className="section" style={{ paddingTop: 24 }}>
        {perms.has('content:edit') ? (
          <ArticleForm key={editing?.id ?? 'new'} workspace={m.tenant_slug} categories={categories}
            article={editing ? { id: editing.id, slug: editing.slug, title: editing.title, excerpt: editing.excerpt, body_text: blocksToDraftText(editing.blocks),
              category_slug: editing.category_slug, version: editing.current_version, status: editing.status } : undefined} />
        ) : <div className="empty">你的角色沒有 content:edit 權限。</div>}
      </section>

      {perms.has('content:edit') && (
        <section className="section" style={{ paddingTop: 24 }}>
          <div className="section-head"><h2>系列文章</h2><span className="small muted">把相關文章串成系列，文章頁會顯示系列清單與上一篇／下一篇；調整系列不影響審核狀態</span></div>
          <div className="series-admin">
            <div className="panel box">
              <h3>現有系列</h3>
              {series.length === 0 ? <p className="small muted">還沒有系列。</p> : (
                <ul className="small">{series.map((s) => <li key={s.id}><b>{s.title}</b> <span className="muted mono">/{s.slug}</span>・{s.article_count} 篇</li>)}</ul>
              )}
              <form action={createSeriesAction} className="stack" style={{ marginTop: 10 }}>
                <input type="hidden" name="workspace" value={m.tenant_slug} />
                <div className="form-grid">
                  <label>系列名稱<input name="title" required maxLength={80} /></label>
                  <label>網址代稱<input name="slug" required pattern="[a-z0-9][a-z0-9-]{1,60}" placeholder="例如 laptop-basics" /></label>
                </div>
                <label>簡介<input name="description" maxLength={300} /></label>
                <button type="submit" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }}>新增系列</button>
              </form>
            </div>
            {editing && (
              <div className="panel box">
                <h3>「{editing.title}」所屬系列</h3>
                <form action={setSeriesAction} className="stack">
                  <input type="hidden" name="workspace" value={m.tenant_slug} />
                  <input type="hidden" name="id" value={editing.id} />
                  <div className="form-grid">
                    <label>系列
                      <select name="series_id" defaultValue={editing.series_id ?? ''}>
                        <option value="">（不屬於系列）</option>
                        {series.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                      </select>
                    </label>
                    <label>第幾篇<input name="series_order" type="number" min={1} max={999} defaultValue={editing.series_order ?? 1} /></label>
                  </div>
                  <button type="submit" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }}>儲存系列設定</button>
                </form>
              </div>
            )}
          </div>
        </section>
      )}

      {isPlatform && (
        <section className="section">
          <div className="section-head"><h2>官方推薦審核</h2><span className="small muted">創作者文章發布後不會自動進入官方選購指南；需經 候選 → 初審 → 推薦</span></div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>創作者文章</th><th>作者</th><th>狀態</th><th>決定</th></tr></thead>
              <tbody>
                {queue.map((r) => {
                  const next: Array<[string, string]> = !r.feature ? [['nominate', '列為候選']]
                    : r.feature === 'candidate' ? [['reviewed', '通過初審'], ['rejected', '不通過']]
                    : r.feature === 'reviewed' ? [['featured', '設為官方推薦'], ['rejected', '不通過']]
                    : r.feature === 'featured' ? [['rejected', '撤下推薦']] : [['reviewed', '重新初審']];
                  return (
                    <tr key={r.id}>
                      <td><Link href={`/journal/${r.tenant_slug}/${r.slug}`}><u>{r.title}</u></Link></td>
                      <td className="small">{r.tenant_name}</td>
                      <td className="small">{r.feature ? FEATURE[r.feature] : '未提名'}</td>
                      <td><div className="row" style={{ gap: 6 }}>{next.map(([d, label]) => (
                        <form key={d} action={featureAction}>
                          <input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value={d} />
                          <button className={`btn btn-sm ${d === 'featured' ? 'btn-ink' : 'btn-outline'}`} type="submit">{label}</button>
                        </form>
                      ))}</div></td>
                    </tr>
                  );
                })}
                {queue.length === 0 && <tr><td colSpan={4} className="muted">目前沒有已發布的創作者文章。</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
