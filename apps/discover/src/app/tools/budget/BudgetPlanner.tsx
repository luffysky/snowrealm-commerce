'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Minus, Plus } from 'lucide-react';
import { formatMinor } from '@sr/contracts/money'; // zod-free entry: keeps schemas out of the browser bundle

interface Plan {
  key: string; label: string; known_total_minor: string; within_budget: boolean; over_by_minor: string; remaining_minor: string; unknown_fee_items: number;
  lines: Array<{ category_name: string; product_id: string; name: string; merchant_name: string; quantity: number; unit_known_minor: string; line_known_minor: string; unknown_fees: string[] }>;
}
interface Result { plans: Plan[]; unavailable: string[]; currency: string; budget_minor: string; notes: string[]; rule_version: string }

export function BudgetPlanner({ categories }: { categories: Array<{ slug: string; name: string; icon: string }> }) {
  const [budget, setBudget] = useState('60000');
  const [items, setItems] = useState<Record<string, number>>({ laptops: 1, audio: 1 });
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const toggle = (slug: string) => setItems((x) => { const n = { ...x }; if (n[slug]) delete n[slug]; else if (Object.keys(n).length < 6) n[slug] = 1; return n; });
  const qty = (slug: string, d: number) => setItems((x) => ({ ...x, [slug]: Math.min(5, Math.max(1, (x[slug] ?? 1) + d)) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setErr(null);
    try {
      const r = await fetch('/v1/tools/budget', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ market: 'TW', currency: 'TWD', budget: budget.replace(/\D/g, ''), items: Object.entries(items).map(([category, quantity]) => ({ category, quantity })) }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? '計算失敗');
      setRes(j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="budget">
      <form className="panel box stack" onSubmit={submit}>
        <label>總預算（新台幣）
          <input inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, '').slice(0, 9))} required aria-describedby="budget-hint" />
        </label>
        <small id="budget-hint" className="tiny muted">只輸入整數金額，例如 60000。</small>
        <fieldset className="budget-cats">
          <legend className="small muted">想買的品項（最多 6 項，可調數量）</legend>
          {categories.map((c) => {
            const on = items[c.slug] !== undefined;
            return (
              <div key={c.slug} className={`budget-cat ${on ? 'on' : ''}`}>
                <label className="check"><input type="checkbox" checked={on} onChange={() => toggle(c.slug)} />{c.name}</label>
                {on && (
                  <span className="qty" aria-label={`${c.name} 數量`}>
                    <button type="button" aria-label="減少" onClick={() => qty(c.slug, -1)}><Minus size={13} /></button>
                    <b>{items[c.slug]}</b>
                    <button type="button" aria-label="增加" onClick={() => qty(c.slug, 1)}><Plus size={13} /></button>
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
        <button type="submit" className="btn btn-ink" disabled={loading || !Object.keys(items).length || !budget}>{loading ? '計算中…' : '產生組合'}</button>
        {err && <p className="notice err" role="alert">{err}</p>}
      </form>

      <div className="stack" aria-live="polite">
        {!res && <div className="empty">選好預算與品項後按「產生組合」。</div>}
        {res && res.unavailable.length > 0 && <p className="notice">以下品項目前沒有有效報價，未納入：{res.unavailable.join('、')}</p>}
        {res && (
          <div className="plans">
            {res.plans.map((p) => (
              <section key={p.key} className={`panel box plan ${p.within_budget ? 'ok' : 'over'}`}>
                <div className="row spread">
                  <h2>{p.label}</h2>
                  {p.within_budget ? <span className="badge ok"><CheckCircle2 size={12} style={{ display: 'inline', verticalAlign: '-2px' }} /> 在預算內</span>
                    : <span className="badge warn"><AlertTriangle size={12} style={{ display: 'inline', verticalAlign: '-2px' }} /> 超出 {formatMinor(p.over_by_minor, res.currency)}</span>}
                </div>
                <ul className="plan-lines">
                  {p.lines.map((l) => (
                    <li key={l.product_id}>
                      <span><small className="muted">{l.category_name}</small><Link href={`/products/${l.product_id}`}><u>{l.name}</u></Link>
                        <small className="muted">{l.merchant_name.replace('合成', '')}{l.quantity > 1 ? `・${formatMinor(l.unit_known_minor, res.currency)} × ${l.quantity}` : ''}</small></span>
                      <b>{formatMinor(l.line_known_minor, res.currency)}{l.unknown_fees.length ? <span className="unknown"> +未知</span> : null}</b>
                    </li>
                  ))}
                </ul>
                <div className="cost-total">
                  <b>{p.unknown_fee_items ? '已知總額' : '預估總額'}</b>
                  <strong>{formatMinor(p.known_total_minor, res.currency)}{p.unknown_fee_items ? ' +' : ''}</strong>
                </div>
                <p className="tiny muted" style={{ marginTop: 6 }}>{p.within_budget ? `剩餘 ${formatMinor(p.remaining_minor, res.currency)}` : '超出預算'}{p.unknown_fee_items ? `・${p.unknown_fee_items} 項有未知費用` : ''}</p>
              </section>
            ))}
          </div>
        )}
        {res && <ul className="tiny muted" style={{ paddingLeft: 18, margin: 0 }}>{res.notes.map((n) => <li key={n}>{n}</li>)}<li>規則版本 {res.rule_version}</li></ul>}
      </div>
    </div>
  );
}
