
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { FlaskConical } from 'lucide-react';
import { ProblemError } from '@sr/contracts';
import { formatMinor } from '@sr/contracts/money';
import { withTenant, withUser } from '@sr/db';
import { compareOffers, type Comparison } from '@sr/product-radar';
import { TotalText } from '@/components/radar/TotalText.tsx';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '商品比較・Product Radar', robots: { index: false, follow: false } };

const STOCK: Record<string, string> = { in_stock: '有庫存', out_of_stock: '缺貨' };
const RIGHTS: Record<string, string> = { synthetic: '合成測試資料', user_provided: '本人匯入', licensed: '已授權', unknown: '授權未知' };
const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;

/** PR-UI-08: 2–6 offers side by side. Total cost and every uncertainty per offer; unknown is never 0; never ordered by commission. */
export default async function ComparePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };
  const ids = ([] as string[]).concat(sp.offers ?? []);
  const session = devAuthEnabled() ? await getSession() : null;
  const wsParam = one('workspace');
  const m = session && ((wsParam && session.memberships.find((x) => x.tenant_slug === wsParam)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>商品比較</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:read')) return <div className="wrap page-pad"><h1>商品比較</h1><p className="notice">你的角色沒有「檢視商品探索結果」權限。</p></div>;
  const ws = m.tenant_slug;
  let cmp: Comparison | null = null, error = '';
  try {
    cmp = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, (q) => compareOffers(q, ids));
  } catch (e) {
    if (!(e instanceof ProblemError)) throw e;
    error = e.message;
  }
  const head = (label: string) => <th scope="row">{label}</th>;

  return (
    <div className="wrap page-pad radar-detail">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${ws}`}>Product Radar</Link> / 商品比較</span>
      <h1 style={{ margin: 0 }}>商品比較</h1>
      {cmp && <p className="small" style={{ margin: '6px 0 0' }}><b>{cmp.group.kind === 'model' ? `同一件商品：${cmp.group.label}` : `同類別：${cmp.group.label}`}</b>
        <span className="muted">（{cmp.group.kind === 'model' ? '比較不同賣場的報價' : '比較不同型號的規格與總成本'}）</span></p>}
      <p className="small muted" style={{ marginTop: 6 }}>總成本 = 商品價 + 運費。未知不當 0：運費未知時寫「至少」，價格未知時總成本就是未知。佣金只供參考，不影響順序。</p>
      {error && <p className="notice err" role="alert">{error} 請從商品詳情頁的「和同類商品比較」挑選。<Link href={`${adminRoot()}/product-radar?workspace=${ws}`}><u>回到探索結果</u></Link></p>}
      {cmp && <>
        <ul className="uncertain-list compare-notes">{cmp.notes.map((n) => <li key={n} className="small">{n}</li>)}</ul>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="商品比較表">
          <table className="data radar-compare compare-matrix">
            <caption className="sr-only">{cmp.rows.length} 筆商品的比較</caption>
            <thead><tr><th scope="col">項目</th>{cmp.rows.map((r) => (
              <th key={r.id} scope="col">
                <Link href={`${adminRoot()}/product-radar/offers/${r.id}?workspace=${ws}`}>{r.title}</Link>
                {r.synthetic && <><br /><span className="tag tag-sage"><FlaskConical size={11} aria-hidden="true" />合成</span></>}
              </th>
            ))}</tr></thead>
            <tbody>
              {cmp.group.kind === 'category' && cmp.group.spec_dimensions.map((d) => (
                <tr key={d}>{head(d)}{cmp!.rows.map((r) => <td key={r.id}><span className="unknown">未知</span><span className="tiny muted">（待查證）</span></td>)}</tr>
              ))}
              <tr>{head('平台')}{cmp.rows.map((r) => <td key={r.id}>{r.provider_name}</td>)}</tr>
              <tr>{head('品牌／型號')}{cmp.rows.map((r) => <td key={r.id}>{r.brand ?? <span className="unknown">未知</span>}／{r.model ?? <span className="unknown">未知</span>}</td>)}</tr>
              <tr>{head('商品價')}{cmp.rows.map((r) => <td key={r.id}>{r.price_minor === null ? <span className="unknown">未知</span> : formatMinor(r.price_minor, r.currency!)}</td>)}</tr>
              <tr>{head('運費')}{cmp.rows.map((r) => <td key={r.id}>{r.shipping_minor === null ? <span className="unknown">未知</span> : formatMinor(r.shipping_minor, r.currency!)}</td>)}</tr>
              <tr className="compare-total">{head('總成本')}{cmp.rows.map((r) => <td key={r.id}><b><TotalText t={r.total} /></b>{r.lowest_total && <><br /><span className="tag tag-gold">最低總成本</span></>}</td>)}</tr>
              <tr>{head('價格觀測')}{cmp.rows.map((r) => <td key={r.id} className="tiny">{r.price_observed_at ? when(r.price_observed_at) : <span className="unknown">未知</span>}</td>)}</tr>
              <tr>{head('庫存')}{cmp.rows.map((r) => <td key={r.id}>{STOCK[r.stock_status] ?? <span className="unknown">未知</span>}</td>)}</tr>
              <tr>{head('佣金')}{cmp.rows.map((r) => <td key={r.id}>{r.commission_rate === null ? <span className="unknown">未知</span> : <>{pct(r.commission_rate)}<span className="tiny muted">（{r.commission_verified ? '已驗證' : r.commission_evidence_url ? '本人證據' : '未驗證'}）</span></>}</td>)}</tr>
              <tr>{head('每筆佣金約')}{cmp.rows.map((r) => <td key={r.id}>{r.commission_estimate ? formatMinor(r.commission_estimate.minor, r.commission_estimate.currency) : <span className="unknown">未知</span>}</td>)}</tr>
              <tr>{head('證據有效至')}{cmp.rows.map((r) => <td key={r.id} className="tiny">{r.commission_valid_until ?? <span className="unknown">未知</span>}</td>)}</tr>
              <tr>{head('使用權')}{cmp.rows.map((r) => <td key={r.id} className="tiny">{RIGHTS[r.rights] ?? r.rights}</td>)}</tr>
              <tr>{head('不確定的地方')}{cmp.rows.map((r) => (
                <td key={r.id} className="tiny">{r.uncertainties.length === 0 ? '沒有已知缺口' : <ul className="uncertain-list">{r.uncertainties.map((u) => <li key={u.code}>{u.text}</li>)}</ul>}</td>
              ))}</tr>
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
