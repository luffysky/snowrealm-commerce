'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BadgePercent, Check } from 'lucide-react';
import { formatMinor } from '@sr/contracts/money'; // zod-free entry: keeps schemas out of the browser bundle
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { WishButton } from '@/components/client/lists.tsx';

interface Idea { product_id: string; name: string; art: string; accent: string; category_name: string; price_minor: string; currency: string; merchant_name: string; reasons: string[]; has_deal: boolean }

const BUDGETS = [['0', '1000', 'NT$1,000 以下'], ['1000', '3000', 'NT$1,000–3,000'], ['3000', '10000', 'NT$3,000–10,000'], ['10000', '30000', 'NT$10,000–30,000'], ['30000', '100000', 'NT$30,000 以上']] as const;

export function GiftFinder({ occasions, interests, initialOccasion = 'birthday' }: { occasions: Array<{ key: string; label: string }>; interests: Array<{ key: string; label: string }>; initialOccasion?: string }) {
  const [occasion, setOccasion] = useState(initialOccasion);
  const [picked, setPicked] = useState<string[]>([]);
  const [budget, setBudget] = useState(2);
  const [res, setRes] = useState<{ ideas: Idea[]; relaxed: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const toggle = (k: string) => setPicked((x) => (x.includes(k) ? x.filter((y) => y !== k) : x.length < 5 ? [...x, k] : x));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setErr(null);
    try {
      const [min, max] = BUDGETS[budget]!;
      const r = await fetch('/v1/tools/gifts', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ market: 'TW', occasion, interests: picked, budget_min: min, budget_max: max }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? '查詢失敗');
      setRes(j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="gifts">
      <form className="panel box stack" onSubmit={submit}>
        <fieldset className="chip-field">
          <legend>場合</legend>
          {occasions.map((o) => <button type="button" key={o.key} className="chip" aria-pressed={occasion === o.key} onClick={() => setOccasion(o.key)}>{o.label}</button>)}
        </fieldset>
        <fieldset className="chip-field">
          <legend>對方的興趣（可複選，最多 5 個）</legend>
          {interests.map((i) => (
            <button type="button" key={i.key} className="chip" aria-pressed={picked.includes(i.key)} onClick={() => toggle(i.key)}>
              {picked.includes(i.key) && <Check size={12} aria-hidden="true" />}{i.label}
            </button>
          ))}
        </fieldset>
        <fieldset className="chip-field">
          <legend>預算</legend>
          {BUDGETS.map((b, i) => <button type="button" key={b[2]} className="chip" aria-pressed={budget === i} onClick={() => setBudget(i)}>{b[2]}</button>)}
        </fieldset>
        <button type="submit" className="btn btn-ink" disabled={loading}>{loading ? '尋找中…' : '找禮物'}</button>
        <p className="tiny muted">不需要也不會保存對方的姓名、生日或其他個人資料。推薦依類別、場合與預算計算，不依佣金排序。</p>
        {err && <p className="notice err" role="alert">{err}</p>}
      </form>

      <div aria-live="polite">
        {!res && <div className="empty">選好條件後按「找禮物」。</div>}
        {res?.relaxed && <p className="notice" style={{ marginBottom: 12 }}>這個預算內符合的禮物不多，以下也列出略超出或低於預算的選項。</p>}
        {res && res.ideas.length === 0 && <div className="empty">找不到合適的禮物，試試調整預算或興趣。</div>}
        {res && res.ideas.length > 0 && (
          <div className="gift-grid">
            {res.ideas.map((g) => (
              <article key={g.product_id} className="pcard">
                <div className="pcard-media">
                  {g.has_deal && <span className="tag tag-gold"><BadgePercent size={12} aria-hidden="true" />優惠中</span>}
                  <div className="pcard-wish"><WishButton productId={g.product_id} /></div>
                  <Link href={`/products/${g.product_id}`} tabIndex={-1} aria-hidden="true"><ProductArt kind={g.art} accent={g.accent} className="pcard-art" /></Link>
                </div>
                <div className="pcard-body">
                  <span className="tiny muted">{g.category_name}</span>
                  <Link href={`/products/${g.product_id}`} className="pcard-title">{g.name}</Link>
                  <ul className="gift-reasons">{g.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  <div className="pcard-price"><b>{formatMinor(g.price_minor, g.currency)}</b><span>起</span></div>
                  <Link href={`/products/${g.product_id}`} className="btn btn-ink btn-sm">查看比價</Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
