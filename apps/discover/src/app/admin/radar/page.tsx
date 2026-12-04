
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { AlertTriangle, Check, X } from 'lucide-react';
import { withTenant, withUser } from '@sr/db';
import { EVENT_KIND, LICENSE_STATUS, listCalendar, listCompetitors, listExperiments, listObservations, listOpportunities, listSources, listSurveys, surveyReport, textAnswers, SOURCE_KIND, type LicenseStatus } from '@sr/market-radar';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { CompetitorsTab, ExperimentsTab, OpportunitiesTab } from './ResearchTabs.tsx';
import { SurveysTab } from './SurveysTab.tsx';
import { addEventAction, recordObservationAction, reviewEventAction, reviewObservationAction, reviewSourceAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Market Radar' };

const TABS = { sources: '來源與授權', observations: '觀測資料', opportunities: '商機看板', experiments: '實驗', surveys: '問卷與訪談', competitors: '競品矩陣', calendar: '節日日曆' } as const;
type Tab = keyof typeof TABS;
const LIC_TONE: Record<LicenseStatus, string> = { approved: 'ok', pending: 'warn', unknown: '', restricted: 'warn', denied: '' };
const FLAGS = [['allow_internal', '內部研究'], ['allow_public_display', '公開顯示'], ['allow_derived', '衍生指標'], ['show_prices', '價格'], ['show_reviews', '評論'], ['show_rankings', '榜單']] as const;

export default async function RadarAdmin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>Market Radar</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const tab: Tab = sp.tab && sp.tab in TABS ? (sp.tab as Tab) : 'sources';
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  const canEdit = perms.has('radar:edit');
  const canManage = perms.has('radar:manage');
  const { sources, drafts, reviewed, events, opportunities, experiments, competitors, surveys } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    sources: await listSources(q),
    drafts: await listObservations(q, { status: 'draft' }),
    reviewed: [...await listObservations(q, { status: 'verified' }), ...await listObservations(q, { status: 'rejected' })],
    events: await listCalendar(q, 'TW'),
    opportunities: tab === 'opportunities' || tab === 'experiments' ? await listOpportunities(q) : [],
    experiments: tab === 'experiments' ? await listExperiments(q) : [],
    competitors: tab === 'competitors' ? await listCompetitors(q) : [],
    surveys: tab === 'surveys' ? await listSurveys(q) : [],
  }));
  const selectedSurvey = tab === 'surveys'
    ? (surveys.find((s) => s.id === sp.survey) ?? surveys.find((s) => s.state === 'open' && s.kind === 'survey') ?? surveys[0] ?? null) : null;
  const ctx = { tenantId: m.tenant_id, userId: session.user.id, permissions: perms };
  const { report, texts } = selectedSurvey
    ? await withTenant(db, ctx, async (q) => {
        const report = await surveyReport(q, selectedSurvey.id);
        const texts: Record<string, string[]> = {};
        if (canManage && !report.suppressed) for (const qq of selectedSurvey.questions.filter((x) => x.type === 'text')) texts[qq.id] = await textAnswers(q, ctx, selectedSurvey.id, qq.id);
        return { report, texts };
      })
    : { report: null, texts: {} };
  const due = sources.filter((s) => s.review_due).length;

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / Market Radar</span>
      <h1 style={{ margin: 0 }}>Market Radar</h1>
      <p className="small muted" style={{ marginTop: 6 }}>
        研究流程：來源授權 → 觀測與驗證 → 商機（引用已驗證證據）→ 事前登記的實驗。來源要先通過授權審核才能使用；每種用途分開核准，未核准一律不可用。觀測資料需有網址、期間、單位與統計口徑，驗證後才算數。節日日期需對照官方公告才能確認，確認後只通知 Studio，不會自動發布。
      </p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <nav className="row small" aria-label="Market Radar" style={{ margin: '16px 0' }}>
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link key={t} className="chip" aria-current={t === tab ? 'page' : undefined} href={`${adminRoot()}/radar?tab=${t}`}>
            {TABS[t]}
            {t === 'sources' && due > 0 && <span className="badge-count" title="到期需複核">{due}</span>}
            {t === 'observations' && drafts.length > 0 && <span className="badge-count" title="待驗證">{drafts.length}</span>}
          </Link>
        ))}
      </nav>

      {tab === 'sources' && (
        <div className="stack">
          <div className="table-scroll">
            <table className="data radar-matrix">
              <caption className="sr-only">研究來源與授權矩陣</caption>
              <thead><tr><th>來源</th><th>類型</th><th>市場</th><th>取得方式</th><th>授權</th>{FLAGS.map(([, l]) => <th key={l}>{l}</th>)}<th>下次複核</th></tr></thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.id}>
                    <td>{s.url ? <a href={s.url} target="_blank" rel="noopener nofollow"><u>{s.name}</u></a> : <b>{s.name}</b>}<div className="tiny muted">{s.notes}</div></td>
                    <td className="small">{SOURCE_KIND[s.kind] ?? s.kind}</td>
                    <td className="small">{s.markets.join('、')}</td>
                    <td className="small">{{ api: 'API', manual: '人工登錄', import: '匯入', none: '不取得' }[s.access_method]}</td>
                    <td><span className={`badge ${LIC_TONE[s.license_status]}`}>{LICENSE_STATUS[s.license_status]}</span></td>
                    {FLAGS.map(([k, l]) => <td key={k} className="center">{s[k] ? <Check size={16} aria-label={`${l}：允許`} /> : <span className="muted" aria-label={`${l}：不允許`}>—</span>}</td>)}
                    <td className="small">{s.next_review_at ?? '—'}{s.review_due && <div className="tiny" style={{ color: 'var(--danger)' }}><AlertTriangle size={12} aria-hidden="true" /> 已到期</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && (
            <details className="panel box">
              <summary><b>審核來源授權</b></summary>
              <form action={reviewSourceAction} className="stack" style={{ marginTop: 12 }}>
                <div className="form-grid">
                  <label>來源<select name="id" required>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}（{LICENSE_STATUS[s.license_status]}）</option>)}</select></label>
                  <label>授權狀態<select name="license_status" defaultValue="pending">{Object.entries(LICENSE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label>授權條款網址<input name="terms_url" type="url" placeholder="https://…（外部來源核准時必填）" /></label>
                  <label>下次複核日期<input name="next_review_at" type="date" required /></label>
                </div>
                <fieldset className="row small" style={{ gap: 14, flexWrap: 'wrap', border: 0, padding: 0 }}>
                  <legend className="small" style={{ marginBottom: 6 }}>允許的用途（只有「已核准」時才會生效）</legend>
                  {FLAGS.map(([k, l]) => <label key={k} className="row" style={{ gap: 6 }}><input type="checkbox" name={k} />{l}</label>)}
                </fieldset>
                <label>備註<input name="notes" maxLength={300} /></label>
                <div><button className="btn btn-ink btn-sm" type="submit">儲存審核結果</button></div>
              </form>
            </details>
          )}
        </div>
      )}

      {tab === 'observations' && (
        <div className="stack">
          <h2 className="h3">待驗證（{drafts.length}）</h2>
          {drafts.length === 0 ? <div className="empty">沒有待驗證的觀測。</div> : (
            <ul className="mod-list">
              {drafts.map((o) => {
                const blocked = !(o.license_status === 'approved' && o.allow_internal);
                return (
                  <li key={o.id} className="panel box mod-item">
                    <div className="row spread small"><b>{o.metric}</b><span className="muted">{o.source_name}・{o.period_start} – {o.period_end}</span></div>
                    <p><b>{o.value}</b> {o.unit}・樣本 {o.sample_size ?? '未知'}{o.denominator && `・分母：${o.denominator}`}</p>
                    <p className="small muted">口徑：{o.method}{o.evidence_url && <> ・<a href={o.evidence_url} target="_blank" rel="noopener nofollow"><u>證據</u></a></>}</p>
                    {blocked && <p className="notice" style={{ margin: 0 }}>來源授權「{LICENSE_STATUS[o.license_status]}」，尚未核准內部研究使用，不能驗證。</p>}
                    {canManage && (
                      <div className="mod-actions">
                        {!blocked && (
                          <form action={reviewObservationAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="decision" value="verify" />
                            <button className="btn btn-ink btn-sm" type="submit"><Check size={15} aria-hidden="true" />驗證</button></form>
                        )}
                        <form action={reviewObservationAction} className="mod-actions" style={{ flex: '1 1 260px' }}>
                          <input type="hidden" name="id" value={o.id} /><input type="hidden" name="decision" value="reject" />
                          <input name="note" maxLength={200} placeholder="退回原因" aria-label="退回原因" />
                          <button className="btn btn-outline btn-sm" type="submit"><X size={15} aria-hidden="true" />退回</button>
                        </form>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {canEdit && (
            <details className="panel box">
              <summary><b>新增觀測</b></summary>
              <form action={recordObservationAction} className="stack" style={{ marginTop: 12 }}>
                <div className="form-grid">
                  <label>來源<select name="source_id" required>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}（{LICENSE_STATUS[s.license_status]}）</option>)}</select></label>
                  <label>指標<input name="metric" required maxLength={80} placeholder="例如：搜尋熱度「行動電源」" /></label>
                  <label>數值<input name="value" required inputMode="decimal" pattern="-?\d{1,12}(\.\d{1,6})?" /></label>
                  <label>單位<input name="unit" required maxLength={20} placeholder="次、%、指數…" /></label>
                  <label>開始日<input name="period_start" type="date" required /></label>
                  <label>結束日<input name="period_end" type="date" required /></label>
                  <label>樣本數（未知請留空）<input name="sample_size" type="number" min={1} /></label>
                  <label>分母／母體<input name="denominator" maxLength={120} /></label>
                  <label>分類代稱（選填）<input name="category_slug" maxLength={40} placeholder="laptops" /></label>
                  <label>地區<input name="region" defaultValue="台灣" maxLength={40} /></label>
                </div>
                <label>統計口徑<input name="method" required minLength={4} maxLength={200} placeholder="怎麼算的、排除了什麼" /></label>
                <label>證據網址（外部來源必填）<input name="evidence_url" type="url" placeholder="https://…" /></label>
                <div><button className="btn btn-ink btn-sm" type="submit">儲存為草稿</button></div>
              </form>
            </details>
          )}

          <h2 className="h3" style={{ marginTop: 12 }}>已審核</h2>
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th>指標</th><th>數值</th><th>期間</th><th>來源</th><th>狀態</th></tr></thead>
              <tbody>
                {reviewed.map((o) => (
                  <tr key={o.id}>
                    <td>{o.metric}<div className="tiny muted">{o.method}</div></td>
                    <td>{o.value} {o.unit}<div className="tiny muted">樣本 {o.sample_size ?? '未知'}</div></td>
                    <td className="small">{o.period_start} – {o.period_end}</td>
                    <td className="small">{o.source_name}</td>
                    <td>{o.status === 'verified' ? <span className="badge ok">已驗證</span> : <span className="badge">已退回</span>}{o.review_note && <div className="tiny muted">{o.review_note}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'opportunities' && <OpportunitiesTab items={opportunities} observations={[...drafts, ...reviewed]} canEdit={canEdit} canManage={canManage} />}
      {tab === 'experiments' && <ExperimentsTab items={experiments} opportunities={opportunities} canEdit={canEdit} canManage={canManage} />}
      {tab === 'surveys' && <SurveysTab items={surveys} selected={selectedSurvey} report={report} texts={texts} canEdit={canEdit} canManage={canManage} />}
      {tab === 'competitors' && <CompetitorsTab items={competitors} canEdit={canEdit} canManage={canManage} />}

      {tab === 'calendar' && (
        <div className="stack">
          <p className="small muted">台灣（Asia/Taipei）。<Link href="/calendar"><u>看公開日曆</u></Link></p>
          <ul className="mod-list">
            {events.map((e) => (
              <li key={e.id} className="panel box mod-item">
                <div className="row spread small">
                  <span><b>{e.name}</b>・{EVENT_KIND[e.kind] ?? e.kind}・{e.starts_on}{e.ends_on !== e.starts_on && ` – ${e.ends_on}`}</span>
                  <span className={`badge ${e.date_status === 'confirmed' ? 'ok' : e.date_status === 'candidate' ? 'warn' : ''}`}>{{ candidate: '候選', confirmed: '已確認', cancelled: '已取消' }[e.date_status]}</span>
                </div>
                {(e.notes || e.source_url) && <p className="tiny muted">{e.notes}{e.source_url && <> ・<a href={e.source_url} target="_blank" rel="noopener nofollow"><u>官方公告</u></a></>}</p>}
                {canManage && e.date_status !== 'cancelled' && (
                  <div className="mod-actions">
                    {e.date_status === 'candidate' && (
                      <form action={reviewEventAction} className="mod-actions" style={{ flex: '2 1 280px' }}>
                        <input type="hidden" name="id" value={e.id} /><input type="hidden" name="action" value="confirm" />
                        <input name="source_url" type="url" required placeholder="官方公告網址 https://…" aria-label={`${e.name} 的官方公告網址`} />
                        <button className="btn btn-ink btn-sm" type="submit"><Check size={15} aria-hidden="true" />確認日期</button>
                      </form>
                    )}
                    <form action={reviewEventAction} className="mod-actions" style={{ flex: '1 1 260px' }}>
                      <input type="hidden" name="id" value={e.id} /><input type="hidden" name="action" value="reschedule" />
                      <input name="starts_on" type="date" required defaultValue={e.starts_on} aria-label={`${e.name} 開始日`} />
                      <input name="ends_on" type="date" defaultValue={e.ends_on} aria-label={`${e.name} 結束日`} />
                      <button className="btn btn-outline btn-sm" type="submit">改期</button>
                    </form>
                    <form action={reviewEventAction}>
                      <input type="hidden" name="id" value={e.id} /><input type="hidden" name="action" value="cancel" />
                      <button className="btn btn-outline btn-sm" type="submit"><X size={15} aria-hidden="true" />取消</button>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <details className="panel box">
              <summary><b>新增候選日期</b></summary>
              <form action={addEventAction} className="stack" style={{ marginTop: 12 }}>
                <div className="form-grid">
                  <label>名稱<input name="name" required maxLength={60} /></label>
                  <label>代稱<input name="slug" required pattern="[a-z0-9][a-z0-9-]{1,60}" placeholder="womens-day" /></label>
                  <label>類型<select name="kind">{Object.entries(EVENT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label>開始日<input name="starts_on" type="date" required /></label>
                  <label>結束日（單日可留空）<input name="ends_on" type="date" /></label>
                  <label>時區<input name="timezone" defaultValue="Asia/Taipei" required /></label>
                  <label>連結主題（逗號分隔）<input name="themes" placeholder="deals, gifts:thanks" /></label>
                  <label>備註<input name="notes" maxLength={200} /></label>
                </div>
                <div><button className="btn btn-ink btn-sm" type="submit">新增為候選</button></div>
              </form>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
