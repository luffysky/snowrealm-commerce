import { Check, FlaskConical, Lock, X } from 'lucide-react';
import {
  COMPETITOR_FIELDS, CONCLUSION_LABEL, EXP_STATE, OPP_STATE, SCORE_VERSION,
  type Competitor, type Experiment, type Observation, type Opportunity,
} from '@sr/market-radar';
import { money, when } from '@/lib/format.ts';
import { competitorAction, experimentAction, opportunityAction } from './actions.ts';

const Hidden = ({ v }: { v: Record<string, string | number> }) => <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;

export function CompetitorsTab({ items, canEdit, canManage }: { items: Competitor[]; canEdit: boolean; canManage: boolean }) {
  return (
    <div className="stack">
      <p className="small muted">只記錄公開可得的資訊與觀察日期，不複製介面或私有資料。「我們的差異化」在實測前都是假設。</p>
      <div className="table-scroll">
        <table className="data radar-matrix">
          <caption className="sr-only">競品矩陣</caption>
          <thead><tr><th>競品</th><th>類型</th><th>學習方向</th>{(['features', 'pricing', 'audience', 'differentiation'] as const).map((k) => <th key={k}>{COMPETITOR_FIELDS[k]}</th>)}<th>狀態</th></tr></thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id}>
                <td>{c.url ? <a href={c.url} target="_blank" rel="noopener nofollow"><u>{c.name}</u></a> : <b>{c.name}</b>}{c.observed_on && <div className="tiny muted">觀察於 {c.observed_on}</div>}</td>
                <td className="small">{c.segment}</td>
                <td className="small">{c.learning}</td>
                {(['features', 'pricing', 'audience', 'differentiation'] as const).map((k) => <td key={k} className="small">{c[k] || <span className="muted">待研究</span>}</td>)}
                <td>{c.claim_status === 'tested' ? <span className="badge ok">已實測</span> : <span className="badge warn">假設</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <details className="panel box">
          <summary><b>更新競品研究</b></summary>
          <form action={competitorAction} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="op" value="update" />
            <div className="form-grid">
              <label>競品<select name="id" required>{items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label>觀察日期<input type="date" name="observed_on" required /></label>
              <label>證據網址（選填）<input type="url" name="evidence_url" placeholder="https://…" /></label>
            </div>
            <div className="form-grid">
              {Object.entries(COMPETITOR_FIELDS).map(([k, l]) => <label key={k}>{l}<textarea name={k} rows={2} maxLength={1000} /></label>)}
            </div>
            <p className="tiny muted">空白欄位會清空原內容；請先參考上表再填。</p>
            <div><button className="btn btn-ink btn-sm" type="submit">儲存</button></div>
          </form>
        </details>
      )}
      {canManage && (
        <details className="panel box">
          <summary><b>標記為已實測</b></summary>
          <form action={competitorAction} className="mod-actions" style={{ marginTop: 12 }}>
            <input type="hidden" name="op" value="tested" />
            <select name="id" aria-label="競品" required>{items.filter((c) => c.claim_status === 'hypothesis').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input name="evidence_url" type="url" required placeholder="實測報告網址 https://…" aria-label="實測報告網址" />
            <button className="btn btn-outline btn-sm" type="submit">標記</button>
          </form>
        </details>
      )}
    </div>
  );
}

const COLS = ['review', 'draft', 'approved', 'rejected'] as const;
const SCORE_FIELDS = [['demand', '需求'], ['fit', '契合度'], ['effort', '成本／工作量'], ['risk', '風險']] as const;

export function OpportunitiesTab({ items, observations, canEdit, canManage }: { items: Opportunity[]; observations: Observation[]; canEdit: boolean; canManage: boolean }) {
  return (
    <div className="stack">
      <p className="small muted">優先分數（{SCORE_VERSION}）＝ 需求×2 ＋ 契合度×2 − 工作量 − 風險。核准前，引用的每筆證據都必須已驗證、來源已授權內部研究；核准後再修改會回到草稿。</p>
      <div className="kanban">
        {COLS.map((col) => {
          const list = items.filter((o) => o.state === col);
          return (
            <section key={col} className="kanban-col" aria-labelledby={`col-${col}`}>
              <h2 id={`col-${col}`} className="h3">{OPP_STATE[col]}（{list.length}）</h2>
              {list.length === 0 && <p className="tiny muted">沒有項目</p>}
              {list.map((o) => {
                const blocked = !o.evidence.length || o.evidence.some((e) => !e.usable);
                return (
                  <article key={o.id} className="panel box opp-card">
                    <div className="row spread"><b>{o.title}</b><span className="opp-score" title="優先分數">{o.score}</span></div>
                    <p className="small">{o.hypothesis}</p>
                    <p className="tiny muted">需求 {o.demand}・契合 {o.fit}・工作量 {o.effort}・風險 {o.risk}・v{o.version}{o.category_slug && `・${o.category_slug}`}</p>
                    {o.cost_note && <p className="tiny muted">成本：{o.cost_note}</p>}
                    <ul className="evidence-list">
                      {o.evidence.length === 0 ? <li className="tiny muted">沒有引用證據</li> : o.evidence.map((e) => (
                        <li key={e.id} className="tiny">{e.usable ? <Check size={12} aria-label="可用" /> : <X size={12} aria-label="不可用" />} {e.metric}</li>
                      ))}
                    </ul>
                    {o.review_note && <p className="tiny muted">審查：{o.review_note}</p>}
                    {col === 'draft' && canEdit && (
                      <form action={opportunityAction}><Hidden v={{ op: 'submit', id: o.id, version: o.version }} /><button className="btn btn-outline btn-sm" type="submit">送審</button></form>
                    )}
                    {col === 'review' && canManage && (
                      <div className="mod-actions">
                        {blocked ? <span className="tiny" style={{ color: 'var(--danger)' }}>證據不足或來源未授權，不能核准</span> : (
                          <form action={opportunityAction}><Hidden v={{ op: 'approve', id: o.id, version: o.version }} /><button className="btn btn-ink btn-sm" type="submit"><Check size={14} aria-hidden="true" />核准</button></form>
                        )}
                        <form action={opportunityAction} className="mod-actions" style={{ flex: '1 1 200px' }}>
                          <Hidden v={{ op: 'reject', id: o.id, version: o.version }} />
                          <input name="note" required minLength={4} placeholder="退回原因" aria-label={`${o.title} 退回原因`} />
                          <button className="btn btn-outline btn-sm" type="submit">退回</button>
                        </form>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
      {canEdit && (
        <details className="panel box">
          <summary><b>新增商機</b></summary>
          <form action={opportunityAction} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="op" value="create" />
            <div className="form-grid">
              <label>標題<input name="title" required minLength={4} maxLength={80} /></label>
              <label>分類代稱（選填）<input name="category_slug" maxLength={40} /></label>
              <label>聯盟授權<select name="affiliate_status"><option value="unknown">未確認</option><option value="pending">申請中</option><option value="approved">已核准</option><option value="not_needed">不需要</option></select></label>
              {SCORE_FIELDS.map(([k, l]) => <label key={k}>{l}（1–5）<select name={k} defaultValue="3">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></label>)}
            </div>
            <label>需求假設<textarea name="hypothesis" rows={2} required minLength={10} maxLength={600} placeholder="誰、在什麼情境、想要什麼，為什麼我們做得到" /></label>
            <label>成本說明<input name="cost_note" maxLength={300} /></label>
            <fieldset style={{ border: 0, padding: 0 }}>
              <legend className="small">引用證據（核准時必須全部已驗證且來源已授權）</legend>
              <div className="evidence-pick">
                {observations.map((o) => (
                  <label key={o.id} className="row small" style={{ gap: 6 }}>
                    <input type="checkbox" name="evidence" value={o.id} />
                    {o.metric}・{o.value} {o.unit}<span className={`badge ${o.status === 'verified' ? 'ok' : 'warn'}`}>{o.status === 'verified' ? '已驗證' : o.status === 'draft' ? '待驗證' : '已退回'}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div><button className="btn btn-ink btn-sm" type="submit">建立草稿</button></div>
          </form>
        </details>
      )}
    </div>
  );
}

export function ExperimentsTab({ items, opportunities, canEdit, canManage }: { items: Experiment[]; opportunities: Opportunity[]; canEdit: boolean; canManage: boolean }) {
  return (
    <div className="stack">
      <p className="small muted">事前登記：假設、受眾、期間、單一主要指標、每組最低樣本、停止規則、預算。登記後計畫鎖定不能改；未到結束日或樣本不足時不能宣布勝出；負面結果一樣保留。樣本是招募目標，不代表統計檢定力。</p>
      {items.map((e) => {
        const open = e.state === 'registered' || e.state === 'running';
        return (
          <article key={e.id} className="panel box exp-card">
            <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
              <b><FlaskConical size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-3px' }} /> {e.key}</b>
              <span className="row small" style={{ gap: 6 }}>
                <span className={`badge ${e.state === 'completed' ? 'ok' : e.state === 'draft' ? '' : 'warn'}`}>{EXP_STATE[e.state]}</span>
                {e.plan_hash && <span className="tiny muted" title={e.plan_hash}><Lock size={12} aria-hidden="true" /> 計畫 {e.plan_hash.slice(0, 8)}</span>}
              </span>
            </div>
            <p className="small">{e.hypothesis}</p>
            <dl className="exp-plan tiny">
              <div><dt>受眾</dt><dd>{e.audience}</dd></div>
              <div><dt>期間</dt><dd>{e.starts_on} – {e.ends_on}</dd></div>
              <div><dt>主要指標</dt><dd>{e.primary_metric}</dd></div>
              <div><dt>每組最低樣本</dt><dd>{e.min_sample_per_variant}</dd></div>
              <div><dt>停止規則</dt><dd>{e.stop_rule}</dd></div>
              <div><dt>預算</dt><dd>{money(e.budget_minor, e.currency)}</dd></div>
            </dl>
            {e.results.length > 0 && (
              <div className="table-scroll">
                <table className="data">
                  <thead><tr><th>組別</th><th>樣本</th><th>數值</th><th>不確定區間</th><th>更新</th></tr></thead>
                  <tbody>
                    {e.variants.map((v) => {
                      const r = e.results.find((x) => x.variant === v);
                      return (
                        <tr key={v}>
                          <td>{v}</td>
                          <td>{r ? <>{r.sample_n}{r.sample_n < e.min_sample_per_variant && <span className="tiny" style={{ color: 'var(--warn)' }}>（未達 {e.min_sample_per_variant}）</span>}</> : '—'}</td>
                          <td>{r?.value ?? '—'}</td>
                          <td className="small">{r ? `${r.ci_low} – ${r.ci_high}` : '—'}</td>
                          <td className="tiny">{r ? when(r.computed_at) : ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {e.conclusion && <p className="notice" style={{ margin: 0 }}><b>{CONCLUSION_LABEL[e.conclusion]}</b>：{e.conclusion_note}</p>}
            <div className="mod-actions">
              {e.state === 'draft' && canManage && (
                <form action={experimentAction}><Hidden v={{ op: 'register', id: e.id }} /><button className="btn btn-ink btn-sm" type="submit"><Lock size={14} aria-hidden="true" />事前登記（鎖定計畫）</button></form>
              )}
              {open && canEdit && (
                <details>
                  <summary className="small">記錄結果</summary>
                  <form action={experimentAction} className="mod-actions" style={{ marginTop: 8 }}>
                    <Hidden v={{ op: 'result', id: e.id }} />
                    <select name="variant" aria-label="組別">{e.variants.map((v) => <option key={v}>{v}</option>)}</select>
                    <input name="sample_n" type="number" min={0} required placeholder="樣本數" aria-label="樣本數" />
                    <input name="value" required inputMode="decimal" placeholder="數值" aria-label="數值" />
                    <input name="ci_low" required inputMode="decimal" placeholder="區間下限" aria-label="區間下限" />
                    <input name="ci_high" required inputMode="decimal" placeholder="區間上限" aria-label="區間上限" />
                    <button className="btn btn-outline btn-sm" type="submit">新增</button>
                  </form>
                </details>
              )}
              {open && canManage && (
                <details>
                  <summary className="small">結束實驗</summary>
                  <form action={experimentAction} className="stack" style={{ marginTop: 8, gap: 6 }}>
                    <Hidden v={{ op: 'close', id: e.id }} />
                    <div className="mod-actions">
                      <select name="action" aria-label="結束方式"><option value="complete">到期完成</option><option value="stop">依停止規則停止</option></select>
                      <select name="conclusion" aria-label="結論">{Object.entries(CONCLUSION_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    </div>
                    <textarea name="note" rows={2} required minLength={10} placeholder="結論與不確定性（例如區間重疊、樣本限制）" aria-label="結論說明" />
                    <div><button className="btn btn-outline btn-sm" type="submit">送出</button></div>
                  </form>
                </details>
              )}
            </div>
          </article>
        );
      })}
      {canEdit && (
        <details className="panel box">
          <summary><b>新增實驗計畫</b></summary>
          <form action={experimentAction} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="op" value="create" />
            <div className="form-grid">
              <label>代稱<input name="key" required pattern="[a-z0-9][a-z0-9-]{1,60}" placeholder="home-hero-test" /></label>
              <label>主要指標（只能一個）<input name="primary_metric" required maxLength={80} /></label>
              <label>每組最低樣本<input name="min_sample" type="number" min={30} defaultValue={100} required /></label>
              <label>開始日<input name="starts_on" type="date" required /></label>
              <label>結束日<input name="ends_on" type="date" required /></label>
              <label>預算（新台幣）<input name="budget" type="number" min={0} defaultValue={0} /></label>
              <label>相關商機（選填）<select name="opportunity_id"><option value="">（無）</option>{opportunities.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></label>
            </div>
            <label>假設（寫出預期方向）<textarea name="hypothesis" rows={2} required minLength={10} maxLength={600} /></label>
            <label>受眾（不含未成年與敏感族群）<input name="audience" required minLength={4} maxLength={200} /></label>
            <label>組別（每行一個，含對照組）<textarea name="variants" rows={2} required defaultValue={'對照組\n'} /></label>
            <label>停止規則<textarea name="stop_rule" rows={2} required minLength={10} maxLength={400} placeholder="什麼情況必須提前停止" /></label>
            <div><button className="btn btn-ink btn-sm" type="submit">建立草稿</button></div>
          </form>
        </details>
      )}
    </div>
  );
}
