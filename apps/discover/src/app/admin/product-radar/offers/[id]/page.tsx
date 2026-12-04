
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ExternalLink, FlaskConical, TriangleAlert } from 'lucide-react';
import { ProblemError } from '@sr/contracts';
import { formatMinor, minorToDecimal } from '@sr/contracts/money';
import { withTenant, withUser } from '@sr/db';
import { ELIGIBILITY_LABEL, FACTOR_LABEL, getOfferDetail, WEIGHTS, type Factor } from '@sr/product-radar';
import { TotalText } from '@/components/radar/TotalText.tsx';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { offerFactsAction } from '../../actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '商品詳情・Product Radar', robots: { index: false, follow: false } };

const STOCK: Record<string, string> = { in_stock: '有庫存', out_of_stock: '缺貨' };
const RIGHTS: Record<string, string> = { synthetic: '合成測試資料', user_provided: '本人匯入（不可公開再散布）', licensed: '已授權', unknown: '授權未知' };
const AI_USE: Record<string, string> = { UNKNOWN: '未知', ALLOWED: '允許', DENIED: '不允許' };
const FACTORS = Object.keys(WEIGHTS) as Factor[];
const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;

/** PR-UI-03: one discovered offer — specs to compare, source, every provider's offer for the same model, commission evidence and validity. */
export default async function OfferDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>商品詳情</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:read')) return <div className="wrap page-pad"><h1>商品詳情</h1><p className="notice">你的角色沒有「檢視商品探索結果」權限。</p></div>;
  let o;
  try {
    o = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, (q) => getOfferDetail(q, id));
  } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') notFound();
    throw e;
  }
  const ws = m.tenant_slug;
  const canWrite = perms.has('radar:write');
  const all = [{ ...o, current: true }, ...o.others.map((x) => ({ ...x, current: false }))];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="wrap page-pad radar-detail">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${ws}`}>Product Radar</Link> / 商品詳情</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <h1 style={{ margin: 0 }}>{o.title}</h1>
        {o.synthetic && <span className="tag tag-sage"><FlaskConical size={12} aria-hidden="true" />合成測試資料</span>}
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>{o.brand ?? '品牌未知'}・型號 {o.model ?? '未知'}・{o.provider_name}・{o.market}・平台商品編號 {o.provider_item_id}</p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}

      <div className="radar-detail-grid">
        <section className="panel box stack" aria-labelledby="d-price">
          <h2 id="d-price" style={{ margin: 0 }}>價格與總成本</h2>
          <dl className="radar-facts">
            <div><dt>商品價</dt><dd>{o.price_minor === null ? <span className="unknown">未知</span> : formatMinor(o.price_minor, o.currency!)}</dd></div>
            <div><dt>運費</dt><dd>{o.shipping_minor === null ? <span className="unknown">未知</span> : formatMinor(o.shipping_minor, o.currency!)}</dd></div>
            <div><dt>總成本</dt><dd><b><TotalText t={o.total} /></b></dd></div>
            <div><dt>價格觀測</dt><dd>{o.price_observed_at ? when(o.price_observed_at) : <span className="unknown">未知</span>}</dd></div>
            <div><dt>庫存</dt><dd>{STOCK[o.stock_status] ?? <span className="unknown">未知</span>}</dd></div>
            <div><dt>資料有效至</dt><dd>{o.expires_at ? when(o.expires_at) : <span className="unknown">未設定</span>}</dd></div>
          </dl>
        </section>

        <section className="panel box stack" aria-labelledby="d-comm">
          <h2 id="d-comm" style={{ margin: 0 }}>佣金與證據</h2>
          <dl className="radar-facts">
            <div><dt>佣金率</dt><dd>{o.commission_rate === null ? <span className="unknown">未知</span> : pct(o.commission_rate)}</dd></div>
            <div><dt>每筆約</dt><dd>{o.commission_estimate ? <>{formatMinor(o.commission_estimate.minor, o.commission_estimate.currency)}<span className="tiny muted">（商品價 × 佣金率，不含運費）</span></> : <span className="unknown">未知</span>}</dd></div>
            <div><dt>驗證</dt><dd>{o.commission_verified ? '平台已驗證' : <span className="unknown">未驗證</span>}</dd></div>
            <div><dt>證據</dt><dd>{o.commission_evidence_url
              ? <a href={o.commission_evidence_url} rel="nofollow noopener noreferrer" target="_blank">證據連結 <ExternalLink size={11} aria-hidden="true" /></a>
              : <span className="unknown">沒有</span>}</dd></div>
            <div><dt>查核日期</dt><dd>{o.commission_checked_at ?? <span className="unknown">未知</span>}</dd></div>
            <div><dt>證據有效至</dt><dd>{o.commission_valid_until
              ? <>{o.commission_valid_until}{o.commission_valid_until < today && <span className="tiny" style={{ color: 'var(--danger)' }}>（已到期）</span>}</>
              : <span className="unknown">未知</span>}</dd></div>
          </dl>
          <p className="tiny muted" style={{ margin: 0 }}>佣金只供你自己評估，不影響買家看到的排序。本人提供的證據不等於平台驗證。</p>
        </section>

        <section className="panel box stack" aria-labelledby="d-src">
          <h2 id="d-src" style={{ margin: 0 }}>來源與使用權</h2>
          <dl className="radar-facts">
            <div><dt>來源</dt><dd>{o.source_url ? <a href={o.source_url} rel="nofollow noopener noreferrer" target="_blank">開啟來源 <ExternalLink size={11} aria-hidden="true" /></a> : <span className="unknown">沒有來源網址</span>}</dd></div>
            <div><dt>資料取得方式</dt><dd>{o.origin === 'mock' ? '模擬平台' : '手動 CSV 匯入'}</dd></div>
            <div><dt>使用權</dt><dd>{RIGHTS[o.rights] ?? o.rights}</dd></div>
            <div><dt>平台資格</dt><dd>{ELIGIBILITY_LABEL[o.provider.eligibility as keyof typeof ELIGIBILITY_LABEL] ?? o.provider.eligibility}{o.provider.emergency_disabled && <span className="tiny" style={{ color: 'var(--danger)' }}>（緊急停用中）</span>}</dd></div>
            <div><dt>政策版本</dt><dd>{o.provider.policy_version}</dd></div>
            <div><dt>AI 使用</dt><dd>{AI_USE[o.provider.ai_use ?? 'UNKNOWN']}</dd></div>
          </dl>
          {o.provider.channel_rules && <p className="tiny muted" style={{ margin: 0 }}>通路規則：{o.provider.channel_rules}</p>}
          <p className="tiny muted" style={{ margin: 0 }}>最後更新 {when(o.fetched_at)}</p>
        </section>
      </div>

      <section className="panel box stack" aria-labelledby="d-unc" style={{ marginTop: 'var(--sp-4)' }}>
        <h2 id="d-unc" style={{ margin: 0 }}><TriangleAlert size={18} aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 6 }} />不確定的地方（{o.uncertainties.length}）</h2>
        {o.uncertainties.length === 0 ? <p className="small" style={{ margin: 0 }}>沒有已知的缺口。</p> : (
          <ul className="uncertain-list">{o.uncertainties.map((u) => <li key={u.code} className="small">{u.text}</li>)}</ul>
        )}
      </section>

      <section aria-labelledby="d-offers" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="d-offers">各平台報價 <span className="tiny muted">（同品牌、同型號；依平台順序，不依佣金）</span></h2>
        {o.others.length === 0 && <p className="small muted">{o.model ? '其他平台還沒有同型號的資料。' : '型號未知，無法對應其他平台的同一件商品。'}</p>}
        <div className="table-scroll" tabIndex={0} role="region" aria-label="各平台報價">
          <table className="data radar-compare">
            <thead><tr><th scope="col">平台</th><th scope="col">商品價</th><th scope="col">運費</th><th scope="col">總成本</th><th scope="col">佣金</th><th scope="col">庫存</th><th scope="col">觀測時間</th></tr></thead>
            <tbody>{all.map((x) => (
              <tr key={x.id} aria-current={x.current ? 'true' : undefined}>
                <th scope="row">{x.current ? x.provider_name : <Link href={`${adminRoot()}/product-radar/offers/${x.id}?workspace=${ws}`}>{x.provider_name}</Link>}{x.current && <span className="tiny muted">（本頁）</span>}{x.synthetic && <span className="tiny muted">・合成</span>}<br /><span className="tiny muted">{x.title}</span></th>
                <td>{x.price_minor === null ? <span className="unknown">未知</span> : formatMinor(x.price_minor, x.currency!)}</td>
                <td>{x.shipping_minor === null ? <span className="unknown">未知</span> : formatMinor(x.shipping_minor, x.currency!)}</td>
                <td><TotalText t={x.total} /></td>
                <td>{x.commission_rate === null ? <span className="unknown">未知</span> : <>{pct(x.commission_rate)}{!x.commission_verified && <span className="tiny muted">（未驗證）</span>}</>}</td>
                <td>{STOCK[x.stock_status] ?? <span className="unknown">未知</span>}</td>
                <td className="tiny">{x.price_observed_at ? when(x.price_observed_at) : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      <section className="panel box stack" aria-labelledby="d-cmp" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="d-cmp" style={{ margin: 0 }}>和同類商品比較</h2>
        {o.others.length + o.peers.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>{!o.model && !o.seed ? '型號與研究類別都未知，找不到可以公平比較的商品。' : '目前沒有同型號或同類別的其他資料。'}</p>
        ) : (
          <form action={adminPath("/admin/product-radar/compare")} method="get" className="stack" style={{ gap: 10 }}>
            <input type="hidden" name="workspace" value={ws} /><input type="hidden" name="offers" value={o.id} />
            <p className="tiny muted" style={{ margin: 0 }}>只列出同一件商品（同品牌同型號）或同一研究類別的商品；本頁商品一定在內，再選 1–5 筆。不相關的商品不會出現在這裡。</p>
            {o.others.length > 0 && (
              <fieldset className="cmp-pick">
                <legend className="small"><b>同型號：{o.brand ?? '品牌未知'} {o.model}</b>（不同賣場的報價）</legend>
                {o.others.map((x) => <label key={x.id} className="radar-pick small"><input type="checkbox" name="offers" value={x.id} />{x.provider_name}・{x.title}・<TotalText t={x.total} /></label>)}
              </fieldset>
            )}
            {o.peers.length > 0 && o.seed && (
              <fieldset className="cmp-pick">
                <legend className="small"><b>同類別：{o.seed.category}</b>（不同型號，比較規格與總成本）</legend>
                {o.peers.map((x) => <label key={x.id} className="radar-pick small"><input type="checkbox" name="offers" value={x.id} />{x.title}{x.synthetic && '（合成）'}・<TotalText t={x.total} /></label>)}
              </fieldset>
            )}
            <button className="btn btn-ink btn-sm" type="submit" style={{ justifySelf: 'start' }}>比較</button>
          </form>
        )}
      </section>

      {o.seed && (
        <section className="panel box stack" aria-labelledby="d-spec" style={{ marginTop: 'var(--sp-5)' }}>
          <h2 id="d-spec" style={{ margin: 0 }}>規格比較重點 <span className="tiny muted">（{o.seed.seed_code}・{o.seed.category}）</span></h2>
          <p className="small" style={{ margin: 0 }}>要確認的規格：{o.seed.spec_dimensions.join('、') || '—'}</p>
          <p className="tiny muted" style={{ margin: 0 }}>規格值沒有可靠的來源前一律「未知」，不從標題猜測。內容方向：{o.seed.content_angles.join('、') || '—'}</p>
        </section>
      )}

      <section className="panel box stack" aria-labelledby="d-score" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="d-score" style={{ margin: 0 }}>商機分數 <span className="tiny muted">（只給你自己排研究順序）</span></h2>
        {!o.score ? <p className="small muted" style={{ margin: 0 }}>尚未計算。</p> : <>
          <p className="small" style={{ margin: 0 }}>{o.score.score === null ? <span className="unknown">研究候選</span> : <>分數 <b>{o.score.score}</b></>}<span className="tiny muted">（資料 {o.score.coverage}%）</span></p>
          <table className="data score-table">
            <caption className="sr-only">商機分數明細</caption>
            <thead><tr><th scope="col">項目（權重）</th><th scope="col">分數</th><th scope="col">依據</th></tr></thead>
            <tbody>{FACTORS.map((f) => { const r = o.score!.factors[f]; return <tr key={f}><th scope="row">{FACTOR_LABEL[f]}（{WEIGHTS[f]}%）</th><td>{r?.value ?? <span className="unknown">未知</span>}</td><td className="tiny">{r?.why ?? '—'}</td></tr>; })}</tbody>
          </table>
        </>}
      </section>

      {canWrite && (
        <section className="panel box stack" aria-labelledby="d-edit" style={{ marginTop: 'var(--sp-5)' }}>
          <h2 id="d-edit" style={{ margin: 0 }}>補上你查到的資料</h2>
          <p className="tiny muted" style={{ margin: 0 }}>留空代表未知（不會當成 0）。運費以 {o.currency ?? '商品幣別'} 計；證據要是 https 連結，例如你登入後台看到的佣金頁面。</p>
          <form action={offerFactsAction} className="radar-facts-form">
            <input type="hidden" name="workspace" value={ws} /><input type="hidden" name="offer" value={o.id} />
            <label className="small">運費{o.currency ? `（${o.currency}）` : ''}<input name="shipping" inputMode="decimal" disabled={!o.currency}
              defaultValue={o.shipping_minor === null || !o.currency ? '' : minorToDecimal(o.shipping_minor, o.currency)} placeholder={o.currency ? '例如 60；不知道就留空' : '商品價未知，不能填運費'} /></label>
            <label className="small">佣金證據連結<input name="evidence_url" type="url" maxLength={500} defaultValue={o.commission_evidence_url ?? ''} placeholder="https://…" disabled={o.synthetic} /></label>
            <label className="small">查核日期<input name="checked_at" type="date" defaultValue={o.commission_checked_at ?? ''} disabled={o.synthetic} /></label>
            <label className="small">證據有效至<input name="valid_until" type="date" defaultValue={o.commission_valid_until ?? ''} disabled={o.synthetic} /></label>
            <button className="btn btn-ink btn-sm" type="submit">儲存</button>
          </form>
          {o.synthetic && <p className="tiny muted" style={{ margin: 0 }}>合成測試資料不能附佣金證據。</p>}
        </section>
      )}
    </div>
  );
}
