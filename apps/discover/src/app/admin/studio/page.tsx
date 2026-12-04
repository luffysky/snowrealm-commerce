
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withTenant, withUser } from '@sr/db';
import { listSocialAccounts, listSocialPosts, MOCK_MODES, shareableArticles, shareableCopy, TARGET_STATE_LABEL } from '@sr/social';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { studioAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Studio 社群排程', robots: { index: false, follow: false } };

const POST_STATUS = { draft: '草稿', approved: '已核准', scheduled: '已排程', cancelled: '已取消', done: '已完成' } as const;
const ACCOUNT_STATE = { active: '可用', reauth_required: '需要重新授權', revoked: '已撤銷' } as const;

export default async function Studio({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>Studio 社群排程</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('social:edit')) return <div className="wrap page-pad"><h1>Studio 社群排程</h1><p className="notice">你的角色沒有「編輯社群貼文」權限。</p></div>;
  const canPublish = perms.includes('social:publish');
  const { accounts, posts, articles, copies } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    accounts: await listSocialAccounts(q), posts: await listSocialPosts(q), articles: await shareableArticles(q), copies: await shareableCopy(q),
  }));
  const active = accounts.filter((a) => a.state === 'active');
  const hidden = (extra: Record<string, string>) => <>{Object.entries({ workspace: m.tenant_slug, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / Studio</span>
      <h1 style={{ margin: 0 }}>Studio 社群排程</h1>
      <p className="notice" style={{ marginTop: 8 }}>目前只有「模擬渠道」：不會連到任何真實社群平台，也不會真的發文。真實平台要等各平台授權（OAuth）申請通過才能接上。</p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <section style={{ marginTop: 16 }} aria-labelledby="acc-h">
        <h2 id="acc-h">渠道帳號</h2>
        <ul className="cost-list">
          {accounts.map((a) => (
            <li key={a.id}>
              <span><b>{a.display_name}</b>・{a.mock_mode ? `模擬：${MOCK_MODES[a.mock_mode]}` : a.provider}・<span className={a.state === 'active' ? '' : 'unknown'}>{ACCOUNT_STATE[a.state as keyof typeof ACCOUNT_STATE] ?? a.state}</span>
                <span className="tiny muted">・{a.has_credential ? '憑證存在 Vault（只存參照）' : '沒有憑證（合成示範帳號）'}</span></span>
              <form action={studioAction}>{hidden({ op: a.state === 'active' ? 'revoke' : 'reauthorize', account: a.id })}
                <button className="btn btn-outline btn-sm" type="submit" aria-label={`${a.state === 'active' ? '撤銷' : '重新授權'}：${a.display_name}`}>{a.state === 'active' ? '撤銷授權' : '重新授權（模擬）'}</button>
              </form>
            </li>
          ))}
        </ul>
        <form action={studioAction} className="mod-actions" style={{ marginTop: 8 }}>{hidden({ op: 'connect' })}
          <input name="name" required maxLength={60} placeholder="帳號名稱" aria-label="模擬帳號名稱" />
          <select name="mode" aria-label="模擬行為">{Object.entries(MOCK_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <button className="btn btn-outline btn-sm" type="submit">連結模擬帳號</button>
        </form>
      </section>

      <section className="panel box stack" style={{ marginTop: 24 }} aria-labelledby="new-h">
        <h2 id="new-h" style={{ margin: 0 }}>新增貼文</h2>
        {articles.length === 0 || active.length === 0 ? <p className="small muted" style={{ margin: 0 }}>需要至少一篇已發布的文章和一個可用的渠道帳號。</p> : (
          <form action={studioAction} className="stack">{hidden({ op: 'create' })}
            <label className="stack" style={{ gap: 4 }}><b className="small">要分享的文章（只能選已發布的）</b>
              <select name="article">{articles.map((a) => <option key={a.id} value={a.id}>{a.title}（v{a.version}）</option>)}</select></label>
            <fieldset className="chip-field"><legend className="small"><b>渠道</b></legend>
              {active.map((a) => <label key={a.id} className="small" style={{ display: 'inline-flex', flexDirection: 'row', gap: 6, alignItems: 'center', color: 'var(--text)', marginRight: 12 }}>
                <input type="checkbox" name="accounts" value={a.id} defaultChecked style={{ flex: 'none' }} />{a.display_name}</label>)}
            </fieldset>
            <label className="stack" style={{ gap: 4 }}><b className="small">貼文文字（每個渠道之後可以分別修改；模擬渠道最多 280 字）</b>
              <textarea name="text" rows={3} maxLength={280} required defaultValue={`${articles[0]!.title}\n${articles[0]!.url_path}`} style={{ fontFamily: 'inherit', fontSize: 14 }} /></label>
            <button className="btn btn-ink btn-sm" type="submit" style={{ justifySelf: 'start' }}>建立草稿</button>
          </form>
        )}
        {active.length > 0 && (
          <form action={studioAction} className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>{hidden({ op: 'create_copy' })}
            <b className="small">或使用 Copy Studio 已核准的文案（文字照核准的版本，不能在這裡改；要改請回 Copy Studio 重新核准）</b>
            {copies.length === 0 ? <p className="small muted" style={{ margin: 0 }}>還沒有已核准的文案。<Link href={`${adminRoot()}/copy?workspace=${m.tenant_slug}`}><u>到 Copy Studio</u></Link></p> : <>
              <select name="copy" aria-label="已核准的文案">{copies.map((c) => <option key={c.id} value={c.id}>{c.title}（v{c.version}，{c.chars} 字）</option>)}</select>
              <fieldset className="chip-field"><legend className="small"><b>渠道</b></legend>
                {active.map((a) => <label key={a.id} className="small" style={{ display: 'inline-flex', flexDirection: 'row', gap: 6, alignItems: 'center', color: 'var(--text)', marginRight: 12 }}>
                  <input type="checkbox" name="accounts" value={a.id} defaultChecked style={{ flex: 'none' }} />{a.display_name}</label>)}
              </fieldset>
              <button className="btn btn-outline btn-sm" type="submit" style={{ justifySelf: 'start' }}>用這份文案建立草稿</button>
            </>}
          </form>
        )}
      </section>

      <section style={{ marginTop: 24 }} aria-labelledby="posts-h">
        <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 id="posts-h" style={{ margin: 0 }}>貼文</h2>
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/studio/calendar?workspace=${m.tenant_slug}`}>發布行事曆</Link>
          {canPublish && process.env.NODE_ENV !== 'production' && (
            <form action={studioAction}>{hidden({ op: 'run' })}<button className="btn btn-outline btn-sm" type="submit">執行下一批發布（開發：時間快轉到下一個排程）</button></form>
          )}
        </div>
        <p className="small muted">流程：草稿 → 核准（綁定目前內容）→ 排程（台北時間）→ 各渠道分別發布。同一則貼文重試不會重複發文；遇到限流會依平台指示的時間重試；授權失效會停止並要求重新授權。</p>
        {posts.length === 0 ? <div className="empty">還沒有貼文。</div> : (
          <ul className="mod-list">
            {posts.map((p) => (
              <li key={p.id} id={`post-${p.id}`} className="panel box mod-item">
                <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span><b>{p.article_title}</b>・文章 v{p.article_version}・貼文 v{p.version}</span>
                  <span className="muted">{POST_STATUS[p.status as keyof typeof POST_STATUS] ?? p.status}{p.scheduled_at && `・${when(p.scheduled_at)}`}</span>
                </div>
                {p.hold_reason && <p className="notice err small" style={{ margin: '6px 0 0' }}>{p.hold_reason}</p>}
                {p.stale && (p.status === 'draft' || p.status === 'approved') && (
                  <div className="mod-actions" style={{ marginTop: 6 }}>
                    <span className="small unknown">{p.source === 'copy' ? '文案在核准後被修改或取消核准；請在 Copy Studio 重新核准後建立新的貼文' : p.current_article_version === null ? '文章已下架，不能分享' : `文章已有新版本（v${p.current_article_version}），要更新貼文後才能核准`}</span>
                    {p.source === 'article' && p.current_article_version !== null && <form action={studioAction}>{hidden({ op: 'refresh', post: p.id })}<button className="btn btn-outline btn-sm" type="submit">更新到最新版本</button></form>}
                  </div>
                )}
                <ul className="cost-list">
                  {p.targets.map((t) => (
                    <li key={t.id} className="studio-target">
                      <div className="row spread" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <span><b>{t.account_name}</b>・{TARGET_STATE_LABEL[t.state]}{t.external_id && <span className="tiny muted">・外部 ID {t.external_id}</span>}{t.attempt > 0 && <span className="tiny muted">・第 {t.attempt} 次</span>}</span>
                        {t.next_attempt_at && <span className="tiny muted">下次 {when(t.next_attempt_at)}</span>}
                      </div>
                      {t.last_error && <p className="tiny" style={{ margin: 0, color: 'var(--danger)' }}>{t.last_error}</p>}
                      {canPublish && t.state === 'failed' && (p.status === 'done' || p.status === 'scheduled') && (
                        <form action={studioAction}>{hidden({ op: 'retry', post: p.id, account: t.account_id })}
                          <button className="btn btn-outline btn-sm" type="submit" aria-label={`重試這個渠道：${t.account_name}`}
                            disabled={t.account_state !== 'active'}>{t.account_state === 'active' ? '重試這個渠道（不會重複貼文）' : '先重新授權帳號才能重試'}</button>
                        </form>
                      )}
                      {(p.status === 'draft' || p.status === 'approved') ? (
                        <form action={studioAction} className="mod-actions">{hidden({ op: 'edit', post: p.id, account: t.account_id })}
                          <textarea name="text" rows={2} maxLength={280} defaultValue={t.text} aria-label={`${t.account_name} 的貼文文字`} style={{ flex: '1 1 300px', fontFamily: 'inherit', fontSize: 13 }} />
                          <button className="btn btn-outline btn-sm" type="submit">修改（需重新核准）</button>
                        </form>
                      ) : <p className="small" style={{ margin: 0, whiteSpace: 'pre-line' }}>{t.text}</p>}
                    </li>
                  ))}
                </ul>
                {canPublish && (
                  <div className="mod-actions">
                    {p.status === 'draft' && !p.stale && <form action={studioAction}>{hidden({ op: 'approve', post: p.id, version: String(p.version) })}<button className="btn btn-ink btn-sm" type="submit">核准這個版本</button></form>}
                    {p.status === 'approved' && !p.stale && (
                      <form action={studioAction} className="mod-actions">{hidden({ op: 'schedule', post: p.id })}
                        <label className="small" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, color: 'var(--text)' }}>發布時間（台北時間）
                          <input type="datetime-local" name="at" required style={{ flex: '0 1 220px' }} /></label>
                        <button className="btn btn-ink btn-sm" type="submit">排程</button>
                      </form>
                    )}
                    {(p.status === 'draft' || p.status === 'approved' || p.status === 'scheduled') && (
                      <form action={studioAction}>{hidden({ op: 'cancel', post: p.id })}<button className="btn btn-outline btn-sm" type="submit" aria-label={`取消貼文：${p.article_title}`}>取消</button></form>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
