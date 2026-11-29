import { CircleHelp, MessageSquareText, Recycle, Wrench } from 'lucide-react';
import type { ConditionComparison, DurabilityEvidence, ReviewSummary } from '@sr/catalog';
import { money } from '@/lib/format.ts';

/**
 * Product page evidence (SPEC §06 P2): new vs refurbished, durability & repairability, review summary.
 * Everything shown has a source and a date; what we do not know is labelled, never filled in.
 */
export function EvidenceSection({ evidence }: { evidence: { conditions: ConditionComparison; durability: DurabilityEvidence[]; reviews: ReviewSummary } }) {
  const { conditions, durability, reviews } = evidence;
  const multi = new Set(conditions.rows.map((r) => r.variant_id)).size > 1;
  const durable = durability.filter((d) => d.has_any);
  return (
    <div className="split" style={{ marginTop: 'var(--sp-5)' }} id="evidence">
      <section className="panel box" aria-labelledby="cond-h">
        <h2 id="cond-h"><Recycle size={20} aria-hidden="true" />全新／整新／二手比較</h2>
        {conditions.rows.length === 0 ? <div className="empty small">目前沒有整新、二手或福利品報價。</div> : (
          <>
            {/* focusable so keyboard users can scroll it on phones (axe: scrollable-region-focusable) */}
            <div className="table-scroll" tabIndex={0} role="region" aria-label="全新、整新與二手報價表">
              <table className="offers-table evidence-table">
                <thead><tr>{multi && <th>規格</th>}<th>狀態</th><th>通路</th><th>售價</th><th>比全新省</th><th>保固</th></tr></thead>
                <tbody>
                  {conditions.rows.map((r, i) => (
                    <tr key={`${r.variant_id}-${r.condition}-${i}`}>
                      {multi && <td className="small">{r.variant_label}</td>}
                      <td className="small"><b>{r.condition_label}</b>{r.grade && `・${r.grade} 級`}{r.refurbisher_label && <><br /><span className="muted">{r.refurbisher_label}</span></>}</td>
                      <td className="small">{r.merchant_name}</td>
                      <td className="price">{money(r.price_minor, r.currency)}</td>
                      <td className="small">{r.condition === 'new' ? '—' : r.saving_minor === null ? <span className="unknown">無法比較</span> : `${money(r.saving_minor, r.currency)}（${r.saving_percent}%）`}</td>
                      <td className="small">{r.warranty_months === null ? <span className="unknown">未知</span> : r.warranty_months === 0 ? '無保固' : `${r.warranty_months} 個月`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {conditions.notes.map((n) => <p key={n} className="tiny muted" style={{ marginTop: 6 }}>{n}</p>)}
            <p className="tiny muted" style={{ marginTop: 6 }}>來源：{[...new Set(conditions.rows.map((r) => r.source))].join('、')}（{conditions.rows[0]!.observed_at.slice(0, 10)}）</p>
          </>
        )}
      </section>

      <div className="stack">
        <section className="panel box" aria-labelledby="dur-h">
          <h2 id="dur-h"><Wrench size={20} aria-hidden="true" />耐用與維修</h2>
          {durable.length === 0 ? <div className="empty small">來源尚未提供保固、維修或零件資訊。</div> : durable.map((d) => (
            <div key={d.variant_label}>
              {durability.length > 1 && <p className="tiny muted" style={{ margin: '0 0 4px' }}>{d.variant_label}</p>}
              <ul className="cost-list evidence-list">
                {d.items.map((i) => (
                  <li key={i.kind}>
                    <span>{i.label}</span>
                    {i.value === null ? <span className="unknown small">未提供</span> : <span className="small">{i.value}<span className="tiny muted">・{i.source}（{i.as_of}）</span></span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className="panel box" aria-labelledby="rev-h">
          <h2 id="rev-h"><MessageSquareText size={20} aria-hidden="true" />評論摘要</h2>
          {reviews.status !== 'available' ? (
            <p className="small muted" style={{ margin: 0 }}><CircleHelp size={14} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px' }} /> {reviews.message}{reviews.status === 'insufficient_sample' && reviews.sample_count !== null && `（目前 ${reviews.sample_count} 則）`}</p>
          ) : (
            <>
              <p className="small" style={{ margin: 0 }}>
                {reviews.rating_avg_5 !== null && <b style={{ fontSize: 22, color: 'var(--forest-text)' }}>{reviews.rating_avg_5.toFixed(1)}</b>}
                {reviews.rating_avg_5 !== null && <span className="muted"> / 5・</span>}
                <span className="muted">{reviews.sample_count} 則評論</span>
              </p>
              {reviews.aspects.length > 0 && (
                <ul className="cost-list evidence-list">
                  {reviews.aspects.map((a) => <li key={a.aspect}><span>{a.aspect}</span><span className="small">{a.positive_share}% 正面・{a.mentions} 次提及</span></li>)}
                </ul>
              )}
              {reviews.hidden_aspects > 0 && <p className="tiny muted">另有 {reviews.hidden_aspects} 個面向提及次數太少，未顯示。</p>}
              <p className="tiny muted" style={{ margin: '6px 0 0' }}>
                {reviews.message} 來源：{reviews.sources.map((s) => `${s.provider}（${s.period_start}～${s.period_end}，${s.sample_count} 則）`).join('；')}
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
