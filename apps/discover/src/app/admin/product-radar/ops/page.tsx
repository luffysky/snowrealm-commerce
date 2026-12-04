
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withUser } from '@sr/db';
import { LAST_STATE_LABEL, providerAudit, radarOpsOverview } from '@sr/product-radar';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { providerDeskAction } from '../providers/actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '營運總覽・Product Radar', robots: { index: false, follow: false } };

const JOB_STATE: Record<string, string> = { succeeded: '完成', partial_success: '部分完成', failed: '失敗', running: '執行中', queued: '排隊中', cancelled: '已取消' };
const ACTION: Record<string, string> = {
  'product_radar.search': '搜尋', 'product_radar.import': 'CSV 匯入', 'product_radar.import_rollback': '匯入回滾', 'product_radar.offer_facts': '補運費／佣金證據',
  'product_radar.schedule_create': '建立定時搜尋', 'product_radar.schedule_pause': '暫停定時搜尋', 'product_radar.schedule_resume': '恢復定時搜尋',
  'product_radar.schedule_delete': '刪除定時搜尋', 'product_radar.provider_emergency_disable': '緊急停用', 'product_radar.provider_emergency_lift': '恢復平台',
  'product_radar.capability_set': '能力變更', 'product_radar.policy_version': '新增政策版本', 'product_radar.limits_set': '調整請求上限',
  'product_radar.launch_check': '上線審批確認', 'product_radar.launch_uncheck': '撤銷上線審批', 'product_radar.eligibility_set': '更新資格',
  'product_radar.provider_enable': '啟用平台', 'product_radar.provider_disable': '停用平台', 'product_radar.export': '匯出 CSV',
  'product_radar.conversions_import': '匯入成效報表', 'product_radar.conversions_rollback': '回滾成效匯入', 'product_radar.fx_snapshot': '記錄匯率',
};

/** PR-UI-11 + PR-008 monitoring: official workspace only; counts and resource codes only (no names, queries or free text). */
export default async function RadarOps({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>Product Radar 營運總覽</h1><p className="notice">只有官方工作空間能使用。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('radar:admin')) return <div className="wrap page-pad"><h1>Product Radar 營運總覽</h1><p className="notice">你的角色沒有「管理 Product Radar 平台政策與緊急停用」權限。</p></div>;
  const [o, log] = await Promise.all([radarOpsOverview(db), providerAudit(db, m.tenant_id, 15)]);
  const pct = (a: number, b: number) => Math.min(100, Math.round((a / b) * 100));

  return (
    <div className="wrap page-pad radar-desk">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${OFFICIAL_TENANT_SLUG}`}>Product Radar</Link> / 營運總覽</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <h1 style={{ margin: 0 }}>Product Radar 營運總覽</h1>
        <Link className="btn btn-outline btn-sm" href={adminPath("/admin/product-radar/providers")}>平台管理</Link>
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>只顯示計數與資源代碼，不顯示任何工作空間的查詢內容、名稱或備註。</p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
      {o.overdue > 0 && <p className="notice err" role="alert">有 {o.overdue} 個定時搜尋已超過預定時間 30 分鐘還沒執行，請確認排程（Cron）是否正常。</p>}

      <section aria-labelledby="ops-usage" style={{ marginTop: 'var(--sp-4)' }}>
        <h2 id="ops-usage">平台請求額度</h2>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="平台請求額度">
          <table className="data radar-compare">
            <thead><tr><th scope="col">平台</th><th scope="col">這個小時</th><th scope="col">近 24 小時</th><th scope="col">調整上限</th></tr></thead>
            <tbody>{o.usage.map((u) => (
              <tr key={u.provider_code}>
                <th scope="row">{u.name}<br /><code className="tiny">{u.provider_code}</code></th>
                <td>{u.used_hour}／{u.hourly_requests}<span className="tiny muted">（{pct(u.used_hour, u.hourly_requests)}%）</span></td>
                <td>{u.used_day}／{u.daily_requests}<span className="tiny muted">（{pct(u.used_day, u.daily_requests)}%）</span></td>
                <td>
                  <form action={providerDeskAction} className="mod-actions">
                    <input type="hidden" name="op" value="limits" /><input type="hidden" name="provider" value={u.provider_code} /><input type="hidden" name="back" value="ops" />
                    <input name="hourly" type="number" min={1} max={100000} defaultValue={u.hourly_requests} aria-label={`${u.name} 每小時上限`} style={{ width: 90 }} />
                    <input name="daily" type="number" min={1} max={1000000} defaultValue={u.daily_requests} aria-label={`${u.name} 24 小時上限`} style={{ width: 100 }} />
                    <button className="btn btn-outline btn-sm" type="submit">套用</button>
                  </form>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      <div className="radar-detail-grid">
        <section className="panel box stack" aria-labelledby="ops-sched">
          <h2 id="ops-sched" style={{ margin: 0 }}>定時搜尋（全部工作空間）</h2>
          {o.schedules.length === 0 ? <p className="small muted" style={{ margin: 0 }}>還沒有定時搜尋。</p> : (
            <ul className="cost-list">{o.schedules.map((r) => (
              <li key={`${r.status}-${r.last_state}`}><span className="small">{r.status === 'active' ? '執行中' : '已暫停'}・上次 {LAST_STATE_LABEL[r.last_state ?? ''] ?? '未執行'}</span><b>{r.n}</b></li>
            ))}</ul>
          )}
        </section>
        <section className="panel box stack" aria-labelledby="ops-jobs">
          <h2 id="ops-jobs" style={{ margin: 0 }}>近 24 小時搜尋任務</h2>
          {o.jobs.length === 0 ? <p className="small muted" style={{ margin: 0 }}>沒有任務。</p> : (
            <ul className="cost-list">{o.jobs.map((j) => <li key={j.state}><span className="small">{JOB_STATE[j.state] ?? j.state}</span><b>{j.n}</b></li>)}</ul>
          )}
        </section>
      </div>

      <section aria-labelledby="ops-audit" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="ops-audit">稽核：近 7 天操作次數</h2>
        {o.actions.length === 0 ? <p className="small muted">沒有紀錄。</p> : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="近 7 天操作次數">
            <table className="data radar-compare">
              <thead><tr><th scope="col">操作</th><th scope="col">工作空間</th><th scope="col">次數</th></tr></thead>
              <tbody>{o.actions.map((a) => (
                <tr key={`${a.action}-${a.tenant_slug}`}><th scope="row">{ACTION[a.action] ?? a.action}<br /><code className="tiny">{a.action}</code></th><td><code className="tiny">{a.tenant_slug}</code></td><td>{a.n}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <h3 style={{ marginTop: 'var(--sp-4)' }}>平台設定變更（最近 15 筆）</h3>
        {log.length === 0 ? <p className="small muted">沒有紀錄。</p> : (
          <ul className="cost-list">{log.map((r, i) => (
            <li key={`${r.created_at}-${i}`}><span className="small">{ACTION[r.action] ?? r.action}・<code className="tiny">{r.resource_ref}</code></span><span className="tiny muted">{when(r.created_at)}</span></li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
