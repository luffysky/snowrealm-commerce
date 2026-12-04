
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { ClipboardList, ExternalLink } from 'lucide-react';
import { SECTION_LABEL, TEMPLATES, type Survey, type SurveyReport } from '@sr/market-radar';
import { when } from '@/lib/format.ts';
import { surveyAction } from './actions.ts';

const STATE: Record<Survey['state'], string> = { draft: '草稿', open: '開放中', closed: '已結束' };

export function SurveysTab({ items, selected, report, texts, canEdit, canManage }: {
  items: Survey[]; selected: Survey | null; report: SurveyReport | null; texts: Record<string, string[]>; canEdit: boolean; canManage: boolean;
}) {
  return (
    <div className="stack">
      <p className="small muted">匿名問卷與訪談大綱。只收成年人、需明確同意、不問個資或敏感資料；文字中的 Email／電話會自動移除。報表只顯示彙總，少於最低人數的選項不顯示。需求與付費意願分開解讀，付費意願不等於實際付費。</p>
      <div className="table-scroll">
        <table className="data">
          <caption className="sr-only">問卷與訪談</caption>
          <thead><tr><th>名稱</th><th>類型</th><th>狀態</th><th>回覆／目標</th><th>撤回</th><th>期間</th><th><span className="sr-only">操作</span></th></tr></thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.id} aria-current={selected?.id === s.id ? 'true' : undefined}>
                <td><Link href={`${adminRoot()}/radar?tab=surveys&survey=${s.id}`}><u>{s.title}</u></Link><div className="tiny muted">{s.key}・{s.template}</div></td>
                <td className="small">{s.kind === 'survey' ? '問卷' : '訪談'}</td>
                <td><span className={`badge ${s.state === 'open' ? 'ok' : s.state === 'draft' ? 'warn' : ''}`}>{STATE[s.state]}</span></td>
                <td>{s.responses} / {s.target_responses}</td>
                <td>{s.withdrawn}</td>
                <td className="tiny">{s.opens_at ? `${when(s.opens_at)} – ${when(s.closes_at!)}` : '—'}</td>
                <td>
                  <div className="mod-actions">
                    {s.state === 'open' && s.kind === 'survey' && <Link className="btn btn-outline btn-sm" href={`/research/${s.key}`} target="_blank">問卷頁<ExternalLink size={12} aria-hidden="true" /></Link>}
                    {canManage && s.state === 'draft' && (
                      <form action={surveyAction} className="mod-actions">
                        <input type="hidden" name="op" value="open" /><input type="hidden" name="id" value={s.id} />
                        <input type="date" name="closes_on" required aria-label={`${s.title} 結束日`} />
                        <button className="btn btn-ink btn-sm" type="submit">開放</button>
                      </form>
                    )}
                    {canManage && s.state === 'open' && (
                      <form action={surveyAction}><input type="hidden" name="op" value="close" /><input type="hidden" name="id" value={s.id} />
                        <button className="btn btn-outline btn-sm" type="submit">結束</button></form>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && report && (
        <section className="panel box stack" aria-labelledby="report-h">
          <h2 id="report-h" className="h3"><ClipboardList size={18} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-3px' }} /> {selected.title}：彙總報表</h2>
          <p className="small muted">有效回覆 {report.n}・已撤回 {report.withdrawn}・最低顯示人數 {report.k}。{report.n < selected.target_responses && `尚未達到目標 ${selected.target_responses} 份，結果僅供參考。`}</p>
          {report.suppressed ? <p className="notice">回覆數未達 {report.k} 份，為保護作答者暫不顯示任何統計。</p> : report.sections.map((sec) => (
            <div key={sec.section} className="stack" style={{ gap: 10 }}>
              <h3 className="h3" style={{ fontSize: 16 }}>{SECTION_LABEL[sec.section]}</h3>
              {sec.questions.map((q) => (
                <div key={q.id} className="report-q">
                  <p className="small"><b>{q.label}</b> <span className="tiny muted">（作答 {q.answered ?? `< ${report.k}`}{q.mean != null && `・平均 ${q.mean}`}）</span></p>
                  {q.cells.length > 0 && (
                    <ul className="bars">
                      {q.cells.map((c) => (
                        <li key={c.label}>
                          <span className="bar-label">{c.label}</span>
                          <span className="bar-track" aria-hidden="true"><span className="bar-fill" style={{ width: `${c.pct ?? 0}%` }} /></span>
                          <span className="bar-val">{c.count == null ? `< ${report.k}` : `${c.count}（${c.pct}%）`}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {q.type === 'text' && (
                    texts[q.id]?.length ? (
                      <details><summary className="small">文字作答（{texts[q.id]!.length}，已去識別化、順序打亂）</summary>
                        <ul className="small">{texts[q.id]!.map((t, i) => <li key={i}>{t}</li>)}</ul></details>
                    ) : <p className="tiny muted">文字作答 {q.text_count ?? `< ${report.k}`} 則{!canManage && '（需審核權限才能閱讀）'}</p>
                  )}
                </div>
              ))}
            </div>
          ))}
          {selected.kind === 'interview' && selected.state === 'open' && canEdit && (
            <details className="panel box">
              <summary><b>記錄一場訪談</b></summary>
              <form action={surveyAction} className="stack" style={{ marginTop: 10 }}>
                <input type="hidden" name="op" value="interview" /><input type="hidden" name="id" value={selected.id} />
                <label>受訪者編號（不可用姓名）<input name="participant" required pattern="P\d{2,3}" placeholder="P01" /></label>
                {selected.questions.map((q) => (
                  <label key={q.id}>{q.label}
                    {q.type === 'text' ? <textarea name={q.id} rows={2} maxLength={500} />
                      : q.type === 'scale' ? <select name={q.id} defaultValue=""><option value="">（略過）</option>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>
                        : <select name={q.id} defaultValue=""><option value="">（略過）</option>{q.options.map((o) => <option key={o}>{o}</option>)}</select>}
                  </label>
                ))}
                <div><button className="btn btn-ink btn-sm" type="submit">儲存訪談重點</button></div>
              </form>
            </details>
          )}
        </section>
      )}

      {canEdit && (
        <details className="panel box">
          <summary><b>從範本建立</b></summary>
          <form action={surveyAction} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="op" value="create" />
            <div className="form-grid">
              <label>範本<select name="template">{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.title}（{t.kind === 'survey' ? '問卷' : '訪談'}）</option>)}</select></label>
              <label>代稱<input name="key" required pattern="[a-z0-9][a-z0-9-]{1,60}" placeholder="shopping-habits-2027" /></label>
              <label>標題（選填）<input name="title" maxLength={80} /></label>
              <label>目標份數<input name="target" type="number" min={1} max={5000} defaultValue={300} required /></label>
            </div>
            <p className="tiny muted">建議：消費者問卷 300–1,000 份、消費者訪談 20–30 人、創作者訪談 15–30 人。目標份數是招募目標，不代表統計檢定力。</p>
            <div><button className="btn btn-ink btn-sm" type="submit">建立草稿</button></div>
          </form>
        </details>
      )}
    </div>
  );
}
