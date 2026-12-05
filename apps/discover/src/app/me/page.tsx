
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { Download, KeyRound, LogOut, MonitorSmartphone, ShieldCheck, SlidersHorizontal, UserRound } from 'lucide-react';
import { withUser } from '@sr/db';
import {
  buildExport, currentConsents, EXPORT_AVAILABLE_DAYS, listMyRequests, POLICY_VERSION, PURPOSES, REQUEST_KINDS, STATUS_LABEL, type PrivacyRequest,
} from '@sr/privacy';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { readStepUp, stepUpAvailable } from '@/lib/stepup.ts';
import { cancelRequestAction, consentAction, privacyRequestAction, stepUpAction } from './actions.ts';
import { LocalData } from './LocalData.tsx';
import { signOut } from '../login/actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '買家中心', robots: { index: false, follow: false } };

const downloadable = (r: PrivacyRequest) =>
  r.status === 'completed' && r.completed_at && Date.now() - new Date(r.completed_at).getTime() < EXPORT_AVAILABLE_DAYS * 86_400_000;

export default async function BuyerCenter({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = await getSession();

  if (!session) {
    return (
      <div className="wrap page-pad me">
        <h1>買家中心</h1>
        <p className="muted">不用登入也能逛、比價、收藏；清單只存在這台裝置。</p>
        <section className="panel box me-card" aria-labelledby="local-h">
          <h2 id="local-h"><MonitorSmartphone size={18} aria-hidden="true" />這台裝置上的資料</h2>
          <LocalData />
        </section>
        <section className="panel box me-card" aria-labelledby="signin-h">
          <h2 id="signin-h"><UserRound size={18} aria-hidden="true" />登入</h2>
          <p className="small muted">登入後可以管理隱私偏好、下載或刪除你的資料。</p>
          <Link className="btn btn-ink" href="/login">電子郵件登入／註冊</Link>
          {devAuthEnabled() && <p className="small">開發環境：<Link href="/dev/login?as=buyer&next=/me"><u>以合成買家登入</u></Link></p>}
        </section>
      </div>
    );
  }

  const u = session.user;
  const db = await getDb();
  const { consents, requests } = await withUser(db, u.id, async (q) => ({ consents: await currentConsents(q), requests: await listMyRequests(q) }));
  const lastAccess = requests.find((r) => r.kind === 'access' && downloadable(r));
  const preview = lastAccess ? await withUser(db, u.id, (q) => buildExport(q)) : null;
  const stepUp = await readStepUp(u.id);
  const open = (k: string) => requests.some((r) => r.kind === k && (r.status === 'received' || r.status === 'in_progress'));

  return (
    <div className="wrap page-pad me">
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0 }}>買家中心</h1>
          <p className="muted small" style={{ margin: '4px 0 0' }}>{u.display_name}{session.memberships.length > 0 && <>・<Link href={adminPath("/admin")}><u>工作空間後台</u></Link></>}</p>
        </div>
        {devAuthEnabled() ? <Link className="btn btn-outline btn-sm" href="/dev/logout"><LogOut size={15} aria-hidden="true" />登出</Link> : <form action={signOut}><button className="btn btn-outline btn-sm" type="submit"><LogOut size={15} aria-hidden="true" />登出</button></form>}
      </div>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <div className="me-grid">
        <section className="panel box me-card" aria-labelledby="local-h">
          <h2 id="local-h"><MonitorSmartphone size={18} aria-hidden="true" />這台裝置上的資料</h2>
          <p className="tiny muted">願望清單與比較清單只存在瀏覽器，不會上傳。跨裝置同步要等正式登入上線。</p>
          <LocalData />
        </section>

        <section className="panel box me-card" aria-labelledby="pref-h">
          <h2 id="pref-h"><SlidersHorizontal size={18} aria-hidden="true" />通知與偏好</h2>
          <p className="tiny muted">全部預設關閉，隨時可以改。每次變更都會記錄時間與政策版本（{POLICY_VERSION}）。</p>
          <ul className="consent-list">
            {consents.map((c) => {
              const on = c.state === 'granted';
              const p = PURPOSES[c.purpose];
              return (
                <li key={c.purpose}>
                  <div><b>{p.label}</b><span className="tiny muted">{p.help}{c.recorded_at && `・${when(c.recorded_at)} 更新`}</span></div>
                  <form action={consentAction}>
                    <input type="hidden" name="purpose" value={c.purpose} /><input type="hidden" name="state" value={on ? 'withdrawn' : 'granted'} />
                    <button type="submit" className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={`${p.label}：${on ? '已開啟，按一下關閉' : '已關閉，按一下開啟'}`}>
                      <span aria-hidden="true" />
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section className="panel box me-card" id="privacy" aria-labelledby="privacy-h">
        <h2 id="privacy-h"><ShieldCheck size={18} aria-hidden="true" />隱私與我的資料</h2>
        <p className="tiny muted">依個人資料保護法：查詢與下載 15 天內完成、更正與刪除 30 天內完成（必要時可延長一次，會告訴你原因）。查詢與下載通常立即完成。</p>

        <div className="me-actions">
          <form action={privacyRequestAction} className="me-action">
            <input type="hidden" name="kind" value="access" />
            <b>{REQUEST_KINDS.access.label}</b><span className="tiny muted">{REQUEST_KINDS.access.help}</span>
            <button className="btn btn-outline btn-sm" type="submit" disabled={open('access')}>查詢</button>
          </form>
          <form action={privacyRequestAction} className="me-action">
            <input type="hidden" name="kind" value="export" />
            <b>{REQUEST_KINDS.export.label}</b><span className="tiny muted">{REQUEST_KINDS.export.help}</span>
            <button className="btn btn-outline btn-sm" type="submit" disabled={open('export')}><Download size={15} aria-hidden="true" />建立下載檔</button>
          </form>
          <form action={privacyRequestAction} className="me-action">
            <input type="hidden" name="kind" value="correct" />
            <b>{REQUEST_KINDS.correct.label}</b>
            <label className="sr-only" htmlFor="correct-details">需要更正的內容</label>
            <textarea id="correct-details" name="details" rows={2} maxLength={1000} placeholder="哪裡需要更正？" required minLength={5} />
            <button className="btn btn-outline btn-sm" type="submit" disabled={open('correct')}>送出</button>
          </form>
          <div className="me-action danger">
            <b>{REQUEST_KINDS.delete.label}</b>
            <span className="tiny muted">刪除後帳號會去識別化，無法復原；仍擁有工作空間時需先移轉或關閉。</span>
            {open('delete') ? <span className="small">已送出刪除請求，處理中。</span> : stepUp ? (
              <form action={privacyRequestAction} className="stack" style={{ gap: 6 }}>
                <input type="hidden" name="kind" value="delete" />
                <label className="small">輸入「刪除」確認<input name="confirm" required pattern="刪除" autoComplete="off" /></label>
                <button className="btn btn-danger btn-sm" type="submit">送出刪除請求</button>
                <span className="tiny muted">身分驗證於 {when(stepUp.toISOString())} 完成，10 分鐘內有效。</span>
              </form>
            ) : stepUpAvailable() ? (
              <form action={stepUpAction}><button className="btn btn-outline btn-sm" type="submit"><KeyRound size={15} aria-hidden="true" />{devAuthEnabled() ? '先重新驗證身分（開發用）' : '以電子郵件重新驗證身分'}</button></form>
            ) : <span className="small muted">需要正式登入服務才能重新驗證身分，目前尚未開放。</span>}
          </div>
        </div>

        {preview && (
          <details className="me-preview" open>
            <summary><b>本站保存的你的資料</b></summary>
            <dl className="me-kv dl">
              <div><dt>帳號</dt><dd>{preview.account.display_name}（{preview.account.status}）</dd></div>
              <div><dt>工作空間</dt><dd>{preview.workspaces.length ? preview.workspaces.map((w) => `${(w as { workspace: string }).workspace}（${(w as { role: string }).role}）`).join('、') : '無'}</dd></div>
              <div><dt>偏好紀錄</dt><dd>{preview.consent_history.length} 筆</dd></div>
              <div><dt>隱私請求</dt><dd>{preview.privacy_requests.length} 筆</dd></div>
            </dl>
            <ul className="tiny muted">{preview.not_stored_on_server.map((s) => <li key={s}>{s}</li>)}</ul>
          </details>
        )}

        <h3 className="h3" style={{ marginTop: 16 }}>請求紀錄</h3>
        {requests.length === 0 ? <p className="small muted">還沒有任何請求。</p> : (
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th>類型</th><th>狀態</th><th>建立</th><th>期限</th><th>說明</th><th><span className="sr-only">操作</span></th></tr></thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td>{REQUEST_KINDS[r.kind].label}</td>
                    <td>{STATUS_LABEL[r.status]}</td>
                    <td className="small">{when(r.created_at)}</td>
                    <td className="small">{when(r.extended_until ?? r.due_at)}{r.extended_until && <div className="tiny muted">已延長：{r.extension_reason}</div>}</td>
                    <td className="small">{r.resolution_note ?? '—'}</td>
                    <td>
                      {r.kind === 'export' && downloadable(r) && <a className="btn btn-ink btn-sm" href={`/me/privacy/export/${r.id}`} download><Download size={14} aria-hidden="true" />下載</a>}
                      {r.status === 'received' && r.kind !== 'access' && r.kind !== 'export' && (
                        <form action={cancelRequestAction}><input type="hidden" name="id" value={r.id} /><button className="btn btn-outline btn-sm" type="submit">取消</button></form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
