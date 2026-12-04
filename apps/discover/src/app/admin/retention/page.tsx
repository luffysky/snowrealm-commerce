
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { listRetentionPolicies, listRetentionRuns, vaultKeyStatus, type VaultKeyStatus } from '@sr/core';
import { withUser } from '@sr/db';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { getVault } from '@/lib/vault.ts';
import { retentionAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '資料保存期限', robots: { index: false, follow: false } };

const LABEL: Record<string, string> = {
  events_raw: '分析原始事件', audit_general: '一般稽核紀錄', outbox_sent: '已送出的系統事件',
  inbox_orphaned: '去重紀錄', preview_tokens: '草稿預覽連結', comments_rejected: '已拒絕的留言', notifications_read: '已讀的站內通知', mock_channel_posts: '模擬渠道收到的貼文', copy_ai_usage: 'Copy Studio AI 使用紀錄', pr_search_jobs: 'Product Radar 搜尋任務',
};

export default async function RetentionDesk({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>資料保存期限</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('retention:manage')) return <div className="wrap page-pad"><h1>資料保存期限</h1><p className="notice">你的角色沒有「資料保存期限與清理」權限。</p></div>;
  const [policies, runs] = await Promise.all([listRetentionPolicies(db), listRetentionRuns(db, 10)]);
  let key: VaultKeyStatus | null = null;
  try { key = await vaultKeyStatus(db, await (await getVault()).status()); } catch { key = null; } // production has no vault adapter yet

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / 資料保存期限</span>
      <h1 style={{ margin: 0 }}>資料保存期限</h1>
      <p className="small muted" style={{ marginTop: 6 }}>
        每天自動清理超過保存期限的資料（需設定 <code>CRON_SECRET</code>）。分析原始事件刪除前會先彙總成每日計數，成效報表的點擊數不變。
        刪除帳本、同意紀錄、隱私請求、等待中與失敗佇列的事件，以及隱私、站點治理與清理本身的稽核紀錄，都不在清理範圍。每項天數有上下限，變更會寫入稽核。
      </p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <ul className="mod-list" style={{ marginTop: 16 }}>
        {policies.map((p) => (
          <li key={p.key} className="panel box mod-item">
            <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span><b>{LABEL[p.key] ?? p.key}</b>・保存 {p.days} 天{!p.enabled && '（已停用）'}</span>
              <span className="muted">可設定 {p.min_days}–{p.max_days} 天・更新 {when(p.updated_at)}</span>
            </div>
            <p className="tiny muted">{p.description}</p>
            <form action={retentionAction} className="mod-actions">
              <input type="hidden" name="op" value="update" /><input type="hidden" name="key" value={p.key} />
              <input name="days" type="number" min={p.min_days} max={p.max_days} defaultValue={p.days} required aria-label={`${LABEL[p.key] ?? p.key}保存天數`} style={{ flex: '0 1 120px' }} />
              <label className="small" style={{ display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
                <input type="checkbox" name="enabled" defaultChecked={p.enabled} style={{ flex: 'none' }} /> 啟用
              </label>
              <button className="btn btn-outline btn-sm" type="submit">儲存</button>
            </form>
          </li>
        ))}
      </ul>

      <section className="panel box" style={{ marginTop: 16 }} aria-labelledby="vk-h">
        <h2 id="vk-h" style={{ marginTop: 0 }}>Vault 金鑰</h2>
        {!key ? <p className="small muted" style={{ margin: 0 }}>Vault 尚未啟用（正式環境還沒有 KMS／託管 Vault adapter）。</p> : (
          <>
            <p className="small" style={{ margin: 0 }}>使用中：{key.driver} 金鑰第 {key.version} 版・{key.age_days === null ? '啟用時間未知' : `已使用 ${key.age_days} 天`}（建議每 {key.max_age_days} 天輪替）</p>
            {key.rotation_due && <p className="notice err" role="alert" style={{ marginTop: 8 }}>金鑰已超過建議輪替天數：在 <code>VAULT_LOCAL_KEYS</code> 加入新版本金鑰後重新啟動，再執行 rekey 讓舊資料改用新金鑰加密。</p>}
          </>
        )}
      </section>

      <section className="panel box" style={{ marginTop: 16 }} aria-labelledby="run-h">
        <h2 id="run-h" style={{ marginTop: 0 }}>立即清理</h2>
        <form action={retentionAction} className="mod-actions">
          <input type="hidden" name="op" value="run" />
          <input name="confirm" required placeholder="輸入 RUN 確認" aria-label="輸入 RUN 確認立即清理" autoComplete="off" style={{ flex: '0 1 200px' }} />
          <button className="btn btn-danger btn-sm" type="submit">立即清理</button>
        </form>
        <h3 className="small" style={{ margin: '16px 0 6px' }}>最近執行紀錄</h3>
        {runs.length === 0 ? <div className="empty small">還沒有執行過。</div> : (
          <ul className="cost-list">
            {runs.map((r) => (
              <li key={r.id}>
                <span>{when(r.ran_at)}・{r.trigger === 'cron' ? '排程' : '手動'}</span>
                <span className="small">{Object.entries(r.results).map(([k, v]) => `${LABEL[k] ?? k} ${v?.skipped ? '略過' : `${v?.deleted ?? 0}`}`).join('・')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
