
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withUser } from '@sr/db';
import { CAPABILITY_LABEL, ELIGIBILITY_LABEL, launchReadiness, listProviderAdmin, providerAudit, type LaunchReadiness } from '@sr/product-radar';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { providerDeskAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '平台管理・Product Radar', robots: { index: false, follow: false } };

const CAP_STATUS: Record<string, string> = { enabled: '可用', auth_required: '需授權', unsupported: '不支援' };
const AI_USE: Record<string, string> = { UNKNOWN: '未知', ALLOWED: '允許', DENIED: '不允許' };
const ACTION: Record<string, string> = {
  'product_radar.provider_emergency_disable': '緊急停用', 'product_radar.provider_emergency_lift': '恢復',
  'product_radar.capability_set': '能力變更', 'product_radar.policy_version': '新增政策版本',
  'product_radar.limits_set': '調整請求上限', 'product_radar.launch_check': '上線審批確認', 'product_radar.launch_uncheck': '撤銷上線審批',
  'product_radar.eligibility_set': '更新資格', 'product_radar.provider_enable': '啟用平台', 'product_radar.provider_disable': '停用平台',
};

/** PR-UI-10: official workspace only — policy versions, capability status, emergency stop; every action audited. */
export default async function ProviderDesk({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>Product Radar 平台管理</h1><p className="notice">只有官方工作空間能使用。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('radar:admin')) return <div className="wrap page-pad"><h1>Product Radar 平台管理</h1><p className="notice">你的角色沒有「管理 Product Radar 平台政策與緊急停用」權限。</p></div>;
  const [providers, log] = await Promise.all([listProviderAdmin(db), providerAudit(db, m.tenant_id)]);
  const launch = new Map<string, LaunchReadiness>();
  for (const p of providers) launch.set(p.code, await launchReadiness(db, p.code));
  const hidden = (extra: Record<string, string>) => <>{Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;

  return (
    <div className="wrap page-pad radar-desk">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${OFFICIAL_TENANT_SLUG}`}>Product Radar</Link> / 平台管理</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <h1 style={{ margin: 0 }}>Product Radar 平台管理</h1>
        <Link className="btn btn-outline btn-sm" href={adminPath("/admin/product-radar/ops")}>營運總覽（額度、定時搜尋、稽核）</Link>
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>
        只有官方工作空間能用。緊急停用會讓該平台的所有能力立即停止（搜尋、匯入都會被政策閘門拒絕）。
        真實平台要等資格「已驗證」並附上官方證據才能啟用能力；模擬平台永遠不能轉鏈或讀取成交報表。政策版本只能新增、不能覆寫。所有操作都寫入稽核紀錄。
      </p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <ul className="mod-list" style={{ marginTop: 16 }}>
        {providers.map((p) => (
          <li key={p.code} id={`p-${p.code}`} className={`panel box mod-item ${p.emergency_disabled ? 'overdue' : ''}`}>
            <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span><b>{p.name}</b>・<code className="tiny">{p.code}</code>・{p.market}・{p.kind === 'mock' ? '模擬' : p.kind}</span>
              <span className="muted">資格 {ELIGIBILITY_LABEL[p.eligibility as keyof typeof ELIGIBILITY_LABEL] ?? p.eligibility}・{p.enabled ? '已啟用' : '未啟用'}・政策 {p.policy_version}
                {p.emergency_disabled && <b style={{ color: 'var(--danger)' }}>・緊急停用中</b>}</span>
            </div>
            {p.emergency_disabled && p.emergency_reason && <p className="small">停用原因：{p.emergency_reason}{p.emergency_at && `（${when(p.emergency_at)}）`}</p>}

            <div className="table-scroll" tabIndex={0} role="region" aria-label={`${p.name} 的能力狀態`}>
              <table className="data radar-matrix">
                <thead><tr><th scope="col">能力</th><th scope="col">狀態</th><th scope="col">證據</th><th scope="col">變更</th></tr></thead>
                <tbody>{p.capabilities.map((c) => (
                  <tr key={c.capability}>
                    <th scope="row">{CAPABILITY_LABEL[c.capability]}</th>
                    <td className={`cap-${c.status}`}>{CAP_STATUS[c.status]}{c.checked_at && <span className="tiny muted">（{c.checked_at}）</span>}</td>
                    <td className="tiny">{c.evidence_url ? <a href={c.evidence_url} rel="nofollow noopener noreferrer" target="_blank">連結</a> : '—'}</td>
                    <td>
                      <form action={providerDeskAction} className="mod-actions">{hidden({ op: 'capability', provider: p.code, capability: c.capability })}
                        <select name="status" defaultValue={c.status} aria-label={`${p.name} ${CAPABILITY_LABEL[c.capability]} 的狀態`}>
                          <option value="unsupported">不支援</option><option value="auth_required">需授權</option><option value="enabled">可用</option>
                        </select>
                        <input name="evidence_url" type="url" maxLength={500} placeholder="證據 https://…" aria-label={`${CAPABILITY_LABEL[c.capability]} 的證據連結`} style={{ flex: '1 1 140px' }} />
                        <button className="btn btn-outline btn-sm" type="submit">套用</button>
                      </form>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>

            <details>
              <summary className="small">政策版本（{p.policies.length}）</summary>
              <ul className="cost-list">{p.policies.map((v) => (
                <li key={v.version}>
                  <span className="small"><b>{v.version}</b>{v.version === p.policy_version && <span className="tag tag-sage" style={{ marginLeft: 6 }}>目前</span>}
                    ・AI 使用 {AI_USE[v.ai_use] ?? v.ai_use}・跨工作空間重用 {v.cross_tenant_reuse ? '允許' : '不允許'}・快取 {v.cache_ttl_hours ?? '未知'} 小時
                    {v.effective_at && `・生效 ${v.effective_at}`}<br /><span className="tiny muted">{v.channel_rules}{v.note && `｜${v.note}`}</span></span>
                  <span className="tiny muted">{v.evidence_url ? <a href={v.evidence_url} rel="nofollow noopener noreferrer" target="_blank">條款證據</a> : '無證據'}・{when(v.created_at)}</span>
                </li>
              ))}</ul>
              <form action={providerDeskAction} className="radar-facts-form" style={{ marginTop: 8 }}>{hidden({ op: 'policy', provider: p.code })}
                <label className="small">新版本<input name="version" required pattern="v[0-9][0-9a-z.\-]{0,19}" placeholder="例如 v1" /></label>
                <label className="small">AI 使用<select name="ai_use" defaultValue="UNKNOWN"><option value="UNKNOWN">未知</option><option value="ALLOWED">允許</option><option value="DENIED">不允許</option></select></label>
                <label className="small">快取（小時）<input name="cache_ttl_hours" type="number" min={1} max={8760} /></label>
                <label className="small">生效日<input name="effective_at" type="date" /></label>
                <label className="small" style={{ gridColumn: '1 / -1' }}>通路規則摘要<input name="channel_rules" required maxLength={500} /></label>
                <label className="small">條款證據<input name="evidence_url" type="url" maxLength={500} placeholder="https://…" /></label>
                <label className="small">備註<input name="note" maxLength={300} /></label>
                <label className="small radar-inline"><input name="cross_tenant_reuse" type="checkbox" style={{ width: 'auto' }} />允許跨工作空間重用</label>
                <button className="btn btn-outline btn-sm" type="submit">新增版本</button>
              </form>
            </details>

            {launch.get(p.code)?.applicable && (() => {
              const r = launch.get(p.code)!;
              const passed = r.items.filter((i) => i.ok).length;
              return (
                <details className="launch-review">
                  <summary className="small">上線審批（{passed}／{r.items.length}）{r.ready ? '・可以啟用' : '・未完成，不能啟用'}</summary>
                  <ul className="launch-list">{r.items.map((i) => (
                    <li key={i.key} className={i.ok ? 'is-ok' : 'is-missing'}>
                      <span className="small"><b aria-hidden="true">{i.ok ? '✓' : '✗'}</b><span className="sr-only">{i.ok ? '通過：' : '未通過：'}</span>{i.label}</span>
                      <span className="tiny muted">{i.manual ? '人工確認' : '依資料自動判斷'}・{i.detail}</span>
                      {i.manual && (
                        <form action={providerDeskAction} className="mod-actions">{hidden({ op: 'launch_check', provider: p.code, item: i.key, done: i.ok ? '0' : '1' })}
                          {!i.ok && <input name="note" required minLength={5} maxLength={300} placeholder="確認內容（至少 5 字）" aria-label={`${i.label}：確認內容`} style={{ flex: '2 1 200px' }} />}
                          {!i.ok && i.key === 'terms' && <input name="evidence_url" type="url" required maxLength={500} placeholder="官方條款 https://…" aria-label="官方條款連結" style={{ flex: '1 1 160px' }} />}
                          <button className="btn btn-outline btn-sm" type="submit">{i.ok ? '撤銷確認' : '確認'}</button>
                        </form>
                      )}
                    </li>
                  ))}</ul>
                  <form action={providerDeskAction} className="mod-actions">{hidden({ op: 'eligibility', provider: p.code })}
                    <select name="eligibility" defaultValue={p.eligibility} aria-label={`${p.name} 的資格狀態`}>
                      {Object.entries(ELIGIBILITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <input name="evidence_url" type="url" maxLength={500} placeholder="審核結果證據 https://…" aria-label={`${p.name} 資格證據`} style={{ flex: '1 1 160px' }} />
                    <input name="note" maxLength={300} placeholder="備註" aria-label={`${p.name} 資格備註`} style={{ flex: '1 1 140px' }} />
                    <button className="btn btn-outline btn-sm" type="submit">更新資格</button>
                  </form>
                  <form action={providerDeskAction} className="mod-actions">{hidden({ op: p.enabled ? 'provider_off' : 'provider_on', provider: p.code })}
                    <button className="btn btn-sm btn-outline" type="submit" disabled={!p.enabled && !r.ready}>{p.enabled ? '停用這個平台' : '啟用這個平台'}</button>
                    {!p.enabled && !r.ready && <span className="tiny muted">審批全部通過後才能啟用</span>}
                  </form>
                </details>
              );
            })()}

            <form action={providerDeskAction} className="mod-actions">{hidden({ op: p.emergency_disabled ? 'lift' : 'disable', provider: p.code })}
              <input name="reason" required minLength={5} maxLength={300} placeholder={p.emergency_disabled ? '恢復原因（至少 5 字）' : '緊急停用原因（至少 5 字）'} aria-label={`${p.name} ${p.emergency_disabled ? '恢復' : '緊急停用'}原因`} style={{ flex: '2 1 220px' }} />
              {!p.emergency_disabled && <input name="confirm" required placeholder={`輸入 ${p.code} 確認`} aria-label={`輸入 ${p.code} 確認緊急停用`} style={{ flex: '1 1 140px' }} />}
              <button className={`btn btn-sm ${p.emergency_disabled ? 'btn-outline' : 'btn-danger'}`} type="submit">{p.emergency_disabled ? '恢復' : '緊急停用'}</button>
            </form>
          </li>
        ))}
      </ul>

      <section aria-labelledby="audit-h" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="audit-h">稽核紀錄（最近 30 筆）</h2>
        {log.length === 0 ? <p className="small muted">還沒有操作紀錄。</p> : (
          <ul className="cost-list">{log.map((r, i) => (
            <li key={`${r.created_at}-${i}`}><span className="small">{ACTION[r.action] ?? r.action}・<code className="tiny">{r.resource_ref}</code></span><span className="tiny muted">{when(r.created_at)}</span></li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
