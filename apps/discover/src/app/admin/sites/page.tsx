
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withUser } from '@sr/db';
import { BLOCK_TYPES, listAllSites } from '@sr/sites';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { sitesDeskAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '品牌站治理', robots: { index: false, follow: false } };

const STATUS = { draft: '草稿', published: '公開中', suspended: '已暫停', archived: '已封存' } as const;

export default async function SitesDesk({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>品牌站治理</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('site:moderate')) return <div className="wrap page-pad"><h1>品牌站治理</h1><p className="notice">你的角色沒有「平台站點治理」權限。</p></div>;
  const sites = await listAllSites(db);

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / 品牌站治理</span>
      <h1 style={{ margin: 0 }}>品牌站治理</h1>
      <p className="small muted" style={{ marginTop: 6 }}>創作者第一次公開前需要在這裡審核；核准綁定送審時的內容，之後創作者更新可直接發布。暫停會讓公開頁立即下架，原因會顯示給創作者；創作者不能自行解除。恢復後站點回到草稿，由創作者重新發布。每個動作都寫入稽核紀錄。</p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}
      {sites.length === 0 ? <div className="empty" style={{ marginTop: 16 }}>還沒有任何品牌站。</div> : (
        <ul className="mod-list" style={{ marginTop: 16 }}>
          {sites.map((s) => (
            <li key={s.slug} className={`panel box mod-item ${s.status === 'suspended' ? 'overdue' : ''}`}>
              <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span><b>{s.title}</b>・{s.tenant_name}・<code className="tiny">/c/{s.slug}</code></span>
                <span className="muted">{STATUS[s.status]}{s.verified ? '・已驗證' : '・未驗證'}{s.published_version > 0 && `・v${s.published_version}`}・更新 {when(s.updated_at)}{s.tenant_status !== 'active' && '・租戶已停權'}</span>
              </div>
              {s.suspended_reason && <p className="small">暫停原因：{s.suspended_reason}</p>}
              {s.draft && (
                <div className="review-box">
                  <p className="small" style={{ margin: 0 }}><b>待審核</b>{s.review_requested_at && `・${when(s.review_requested_at)} 送審`}{!s.verified && '・第一次公開'}</p>
                  {s.draft.changed_since_submit && <p className="small" style={{ margin: 0, color: 'var(--danger)' }}>送審後內容已被修改，不能核准；請退回或等創作者重新送審。</p>}
                  <dl className="review-fields">
                    <dt>站名</dt><dd>{s.draft.title}</dd>
                    <dt>一句話介紹</dt><dd>{s.draft.tagline || '—'}</dd>
                    <dt>關於</dt><dd className="site-about">{s.draft.about || '—'}</dd>
                    <dt>版面</dt><dd>{s.draft.blocks.map((b) => BLOCK_TYPES[b.type].label).join(' → ')}</dd>
                  </dl>
                  <div className="mod-actions">
                    <form action={sitesDeskAction} className="mod-actions" style={{ flex: '1 1 240px' }}>
                      <input type="hidden" name="op" value="approve" /><input type="hidden" name="slug" value={s.slug} />
                      <input name="note" maxLength={300} placeholder="核准備註（選填）" aria-label={`核准 ${s.slug} 的備註`} />
                      <button className="btn btn-ink btn-sm" type="submit" disabled={s.draft.changed_since_submit}>核准</button>
                    </form>
                    <form action={sitesDeskAction} className="mod-actions" style={{ flex: '1 1 240px' }}>
                      <input type="hidden" name="op" value="reject" /><input type="hidden" name="slug" value={s.slug} />
                      <input name="note" required minLength={5} maxLength={300} placeholder="退回原因（創作者看得到）" aria-label={`退回 ${s.slug} 的原因`} />
                      <button className="btn btn-outline btn-sm" type="submit">退回</button>
                    </form>
                  </div>
                </div>
              )}
              <div className="mod-actions">
                {s.status === 'published' && <Link className="btn btn-outline btn-sm" href={`/c/${s.slug}`}>查看公開頁</Link>}
                {s.status === 'suspended' ? (
                  <form action={sitesDeskAction}><input type="hidden" name="op" value="lift" /><input type="hidden" name="slug" value={s.slug} />
                    <button className="btn btn-outline btn-sm" type="submit">解除暫停</button></form>
                ) : s.status !== 'archived' && (
                  <form action={sitesDeskAction} className="mod-actions" style={{ flex: '2 1 360px' }}>
                    <input type="hidden" name="op" value="suspend" /><input type="hidden" name="slug" value={s.slug} />
                    <input name="reason" required minLength={5} maxLength={300} placeholder="暫停原因（創作者看得到）" aria-label={`暫停 ${s.slug} 的原因`} />
                    <input name="confirm" required placeholder={`輸入 ${s.slug} 確認`} aria-label={`輸入 ${s.slug} 確認暫停`} autoComplete="off" />
                    <button className="btn btn-danger btn-sm" type="submit">暫停</button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
