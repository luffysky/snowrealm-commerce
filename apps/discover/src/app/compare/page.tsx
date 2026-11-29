import Link from 'next/link';
import { ProblemError, Uuid } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { compare, FREE_COMPARE_LIMIT, type CompareResult } from '@sr/tools';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { money, specValue, when } from '@/lib/format.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '規格比較' };

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ v?: string | string[] }> }) {
  const raw = (await searchParams).v;
  const selected = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((x) => Uuid.safeParse(x).success);
  const db = await getDb();
  const options = await withPublic(db, async (q) => (await q.query<{ id: string; name: string; label: string; category: string }>(
    `select v.id, p.name, v.label, c.name as category from product_variants v join products p on p.id = v.product_id
       join categories c on c.id = p.category_id where p.status = 'published' order by c.name, p.name, v.label`)).rows);

  let result: CompareResult | null = null;
  let error: string | null = null;
  if (selected.length) {
    try {
      result = await withPublic(db, (q) => compare(q, { variant_ids: selected, market: DEFAULT_MARKET }));
    } catch (e) {
      if (e instanceof ProblemError) error = e.message === `this plan compares at most ${FREE_COMPARE_LIMIT} items at once`
        ? `免費方案一次最多比較 ${FREE_COMPARE_LIMIT} 項。` : e.code === 'rule_violation' ? '請至少選擇兩個不同的商品。' : '部分商品不存在或已下架。';
      else throw e;
    }
  }

  return (
    <div className="wrap page-pad">
      <span className="tiny muted">T01</span>
      <h1>規格比較</h1>
      <p className="muted">同單位對齊、差異以底色標示。來源沒有提供的欄位顯示「未知」，不會用 AI 推測。</p>

      <details className="card" style={{ marginTop: 16 }} open={!result}>
      <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--forest-text)' }}>{result ? `更改比較商品（已選 ${selected.length} 項）` : '選擇要比較的商品'}</summary>
      <form action="/compare" style={{ marginTop: 12, display: 'grid', gap: 12 }}>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="small muted" style={{ marginBottom: 8 }}>選擇 2–{FREE_COMPARE_LIMIT} 項商品</legend>
          <div className="pgrid" style={{ gap: 8 }}>
            {options.map((o) => (
              <label key={o.id} className="check small">
                <input type="checkbox" name="v" value={o.id} defaultChecked={selected.includes(o.id)} />
                <span>{o.name} <span className="muted">{o.label} · {o.category}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="row"><button className="btn btn-ink btn-sm" type="submit">比較</button>{selected.length > 0 && <Link className="small" href="/compare">清除</Link>}</div>
      </form>
      </details>

      {error && <p className="notice err" role="alert" style={{ marginTop: 16 }}>{error}</p>}
      {!selected.length && <div className="empty" style={{ marginTop: 16 }}>勾選商品後按「比較」。</div>}

      {result && (
        <section className="stack" style={{ marginTop: 24 }}>
          {result.warnings.map((w) => <p key={w} className="notice">{w}</p>)}
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>規格</th>
                  {result.products.map((p) => <th key={p.variant_id}><Link href={`/products/${p.product_id}`}>{p.name}</Link><br /><span className="tiny">{p.label}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {result.spec_rows.map((r) => (
                  <tr key={r.key} className={r.differs ? 'diff' : ''}>
                    <td>{r.label}{r.unit ? <span className="tiny muted">（{r.unit}）</span> : null}</td>
                    {r.values.map((v, i) => {
                      const s = specValue(v, r.unit);
                      return <td key={i}>{s ?? <span className="unknown">未知</span>}</td>;
                    })}
                  </tr>
                ))}
                <tr>
                  <td>最低有效報價</td>
                  {result.products.map((p) => {
                    const o = result.offers.find((x) => x.variant_id === p.variant_id);
                    return <td key={p.variant_id}>{o ? <><b>{money(o.amount_minor, o.currency)}</b><br /><span className="tiny muted">{o.merchant_name} · {when(o.observed_at)}</span></> : <span className="unknown">無有效報價</span>}</td>;
                  })}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="tiny muted">規則版本 {result.rule_version} · 報價為來源觀測值，不含未知運費／稅費。</p>
        </section>
      )}
    </div>
  );
}
