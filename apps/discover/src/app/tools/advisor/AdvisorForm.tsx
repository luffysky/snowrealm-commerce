'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check, CircleHelp, X } from 'lucide-react';
import { formatMinor } from '@sr/contracts/money'; // zod-free entry: keeps schemas out of the browser bundle
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { WishButton } from '@/components/client/lists.tsx';

interface Pick {
  product_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string;
  price_minor: string; currency: string; merchant_name: string; known_total_minor: string; unknown_fees: string[];
  matched: string[]; unverified: string[]; unmet: string[]; over_budget: boolean; reasons: string[];
  sources: Array<{ what: string; provider: string; as_of: string }>;
}
interface Result {
  understood: { category: { name: string } | null; budget_min_minor: string | null; budget_max_minor: string | null; needs: Array<{ label: string }>; requirements: string[] };
  picks: Pick[]; notes: string[]; clarify: string[]; relaxed: boolean; ranking_basis: string; rule_version: string;
}

const EXAMPLES = ['3 萬以內、通勤用的輕薄筆電', '想剪片的筆電，預算 6 萬左右', '降噪耳機 1 萬以下', '2 萬內玩遊戲的顯示卡', '露營用的輕量帳篷'];

export function AdvisorForm({ maxText, maxPicks }: { maxText: number; maxPicks: number }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const ask = async (value: string) => {
    if (value.trim().length < 2) { setErr('請描述你想買什麼'); return; }
    setLoading(true); setErr(null);
    try {
      const r = await fetch('/v1/tools/advisor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ market: 'TW', text: value }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? '查詢失敗');
      setRes(j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const u = res?.understood;
  const budget = u && (u.budget_min_minor || u.budget_max_minor)
    ? [u.budget_min_minor && formatMinor(u.budget_min_minor, 'TWD'), u.budget_max_minor && formatMinor(u.budget_max_minor, 'TWD')].filter(Boolean).join(' – ') + (u.budget_min_minor && !u.budget_max_minor ? ' 以上' : !u.budget_min_minor ? ' 以內' : '')
    : '未指定';

  return (
    <div className="gifts">
      <form className="panel box stack" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <label htmlFor="advisor-text"><b>你想買什麼？</b></label>
        <textarea id="advisor-text" rows={4} maxLength={maxText} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="例如：3 萬以內、通勤用的輕薄筆電，續航要長" style={{ fontFamily: 'inherit', fontSize: 14, lineHeight: 1.6 }} />
        <div className="chip-field" role="group" aria-label="範例">
          {EXAMPLES.map((x) => <button type="button" key={x} className="chip" onClick={() => { setText(x); void ask(x); }}>{x}</button>)}
        </div>
        <button type="submit" className="btn btn-ink" disabled={loading}>{loading ? '尋找中…' : '幫我挑'}</button>
        <p className="tiny muted">
          目前是規則式顧問：從本站資料挑最多 {maxPicks} 個候選，價格與規格都來自資料庫，不自行編造。不依佣金排序。你輸入的文字只用來回答這一次，不會保存。
        </p>
        {err && <p className="notice err" role="alert">{err}</p>}
      </form>

      <div aria-live="polite" className="stack">
        {!res && <div className="empty">說出預算和用途，或點一個範例試試。</div>}
        {res && (
          <div className="panel box small">
            <b>我理解的需求</b>
            <p style={{ margin: '6px 0 0' }}>
              類別：{u?.category?.name ?? '未判斷'}・預算：{budget}
              {u && u.needs.length > 0 && <>・用途：{u.needs.map((n) => n.label).join('、')}</>}
            </p>
            {u && u.requirements.length > 0 && <p className="tiny muted" style={{ margin: '4px 0 0' }}>核對條件：{u.requirements.join('、')}</p>}
          </div>
        )}
        {res?.clarify.map((c) => <p key={c} className="notice">{c}</p>)}
        {res?.notes.map((n) => <p key={n} className="notice">{n}</p>)}
        {res && res.clarify.length === 0 && res.picks.length === 0 && <div className="empty">找不到合適的商品，試試放寬預算或換個說法。</div>}
        {res && res.picks.length > 0 && (
          <div className="gift-grid">
            {res.picks.map((p) => (
              <article key={p.product_id} className="pcard">
                <div className="pcard-media">
                  <div className="pcard-wish"><WishButton productId={p.product_id} /></div>
                  <Link href={`/products/${p.product_id}`} tabIndex={-1} aria-hidden="true"><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></Link>
                </div>
                <div className="pcard-body">
                  <span className="tiny muted">{p.category_name}・{p.variant_label}</span>
                  <Link href={`/products/${p.product_id}`} className="pcard-title">{p.name}</Link>
                  <ul className="advisor-checks">
                    {p.matched.map((m) => <li key={m}><Check size={13} aria-hidden="true" /> {m}</li>)}
                    {p.unverified.map((m) => <li key={m} className="unknown"><CircleHelp size={13} aria-hidden="true" /> {m}：無法確認</li>)}
                    {p.unmet.map((m) => <li key={m} className="unmet"><X size={13} aria-hidden="true" /> 不符合：{m}</li>)}
                  </ul>
                  <ul className="gift-reasons">{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  <div className="pcard-price"><b>{formatMinor(p.price_minor, p.currency)}</b><span>{p.merchant_name}</span></div>
                  {p.unknown_fees.length > 0 && <p className="tiny muted" style={{ margin: 0 }}>已知總成本 {formatMinor(p.known_total_minor, p.currency)}，未知：{p.unknown_fees.join('、')}</p>}
                  <p className="tiny muted" style={{ margin: 0 }}>來源：{p.sources.map((s) => `${s.what} ${s.provider}（${s.as_of}）`).join('；')}</p>
                  <Link href={`/products/${p.product_id}`} className="btn btn-ink btn-sm">查看比價</Link>
                </div>
              </article>
            ))}
          </div>
        )}
        {res && res.picks.length > 0 && <p className="tiny muted">排序方式：{res.ranking_basis}（規則版本 {res.rule_version}）</p>}
      </div>
    </div>
  );
}
