
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { formatMinor } from '@sr/contracts/money';
import { withTenant, withUser } from '@sr/db';
import {
  CONVERSION_HEADERS, listConversionImports, listFxSnapshots, listProviders, MIN_GROUP, performanceReport, type GroupRow, type MoneyTotal,
} from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { reportPeriod } from '@/lib/product-radar.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { performanceAction } from '../actions.ts';
import { ConversionForm } from './ConversionForm.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '成效・Product Radar', robots: { index: false, follow: false } };

function Commission({ t }: { t: MoneyTotal }) {
  const net = t.commission_minor + t.adjustments_minor;
  return <>{t.unknown_commission > 0 && <span className="tiny">至少 </span>}{formatMinor(net, t.currency)}
    {t.unknown_commission > 0 && <span className="tiny muted">（{t.unknown_commission} 筆佣金未知）</span>}
    {t.adjustments_minor !== 0n && <span className="tiny muted">（含調整 {formatMinor(t.adjustments_minor, t.currency)}）</span>}</>;
}

function Breakdown({ id, title, rows, hidden }: { id: string; title: string; rows: GroupRow[]; hidden: number }) {
  return (
    <section aria-labelledby={id} style={{ marginTop: 'var(--sp-5)' }}>
      <h2 id={id}>{title}</h2>
      {rows.length === 0 ? <p className="small muted">沒有達到 {MIN_GROUP} 筆的項目。</p> : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
          <table className="data radar-compare">
            <thead><tr><th scope="col">項目</th><th scope="col">訂單</th><th scope="col">金額</th><th scope="col">佣金（淨額）</th></tr></thead>
            <tbody>{rows.map((r) => r.totals.map((t, i) => (
              <tr key={`${r.key}-${t.currency}`}>
                {i === 0 ? <th scope="row" rowSpan={r.totals.length}>{r.label}</th> : null}
                <td>{t.orders}</td><td>{formatMinor(t.amount_minor, t.currency)}</td><td><Commission t={t} /></td>
              </tr>
            )))}</tbody>
          </table>
        </div>
      )}
      {hidden > 0 && <p className="tiny muted">另有 {hidden} 個項目各少於 {MIN_GROUP} 筆，不單獨顯示（小樣本不顯示）。</p>}
    </section>
  );
}

/** PR-009: conversions from the member's own platform reports — import, FX snapshots, and the performance report. */
export default async function Performance({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>成效</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:read')) return <div className="wrap page-pad"><h1>成效</h1><p className="notice">你的角色沒有「檢視商品探索結果」權限。</p></div>;
  let period;
  try { period = reportPeriod(sp.from, sp.to); } catch { period = reportPeriod(null, null); }
  const target = /^[A-Z]{3}$/.test(sp.currency ?? '') ? sp.currency! : 'TWD';
  const { report, imports, fx, providers } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    report: await performanceReport(q, { from: period.from, to: period.to, currency: target }),
    imports: await listConversionImports(q), fx: await listFxSnapshots(q), providers: await listProviders(q),
  }));
  const ws = m.tenant_slug;
  const canWrite = perms.has('radar:write');
  const csvProviders = providers.filter((p) => p.kind !== 'mock' && p.capabilities.manual_csv === 'enabled' && !p.emergency_disabled).map((p) => ({ code: p.code, name: p.name }));
  const pname = (c: string) => providers.find((p) => p.code === c)?.name ?? c;
  const latestActive = new Map<string, string>();
  for (const i of imports) if (i.state === 'completed' && !latestActive.has(i.provider_code)) latestActive.set(i.provider_code, i.id);

  return (
    <div className="wrap page-pad radar-desk">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${ws}`}>Product Radar</Link> / 成效</span>
      <h1 style={{ margin: 0 }}>成效</h1>
      <p className="small muted" style={{ marginTop: 6 }}>
        匯入你從自己的平台後台下載的成交報表。同一筆訂單不會重複計算，退款、取消、佣金追回以調整紀錄表示，不改原始金額。
        金額保留原幣；換算需要你記錄的匯率（附來源與時間），沒有匯率就不換算。少於 {MIN_GROUP} 筆的分組不單獨顯示。
      </p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}

      <form className="mod-actions" method="get" style={{ marginTop: 12 }} aria-label="報表期間">
        <input type="hidden" name="workspace" value={ws} />
        <label className="small radar-inline">從<input type="date" name="from" defaultValue={period.fromDay} style={{ width: 'auto' }} /></label>
        <label className="small radar-inline">到<input type="date" name="to" defaultValue={period.toDay} style={{ width: 'auto' }} /></label>
        <label className="small radar-inline">換算成<select name="currency" defaultValue={target}>{['TWD', 'USD', 'CNY', 'JPY'].map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <button className="btn btn-outline btn-sm" type="submit">更新</button>
      </form>

      <section aria-labelledby="pf-total" style={{ marginTop: 'var(--sp-4)' }}>
        <h2 id="pf-total">總覽（{period.fromDay}～{period.toDay}，台北時間）</h2>
        {report.totals.length === 0 ? <div className="empty">這段期間沒有成交紀錄。</div> : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="各幣別總覽">
            <table className="data radar-compare">
              <thead><tr><th scope="col">幣別</th><th scope="col">訂單（待確認＋已確認）</th><th scope="col">金額</th><th scope="col">佣金（淨額）</th></tr></thead>
              <tbody>{report.totals.map((t) => (
                <tr key={t.currency}><th scope="row">{t.currency}</th><td>{t.orders}</td><td>{formatMinor(t.amount_minor, t.currency)}</td><td><Commission t={t} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {report.rejected_orders > 0 && <p className="tiny muted">另有 {report.rejected_orders} 筆不成立或已取消，未計入。</p>}
        {report.totals.length > 0 && (
          <p className="small" style={{ marginTop: 8 }}>
            換算成 {report.converted.currency}：{report.converted.amount_minor === null
              ? <span className="unknown">未知（缺 {report.converted.missing.join('、')}→{report.converted.currency} 的匯率）</span>
              : <>金額 {formatMinor(report.converted.amount_minor, report.converted.currency)}・佣金 {formatMinor(report.converted.commission_minor!, report.converted.currency)}
                {report.totals.some((t) => t.unknown_commission > 0) && <span className="tiny">（至少，部分佣金未知）</span>}</>}
            {report.converted.snapshots.length > 0 && <><br /><span className="tiny muted">使用的匯率：{report.converted.snapshots.map((s) => `1 ${s.from_currency} = ${Number(s.rate)} ${s.to_currency}（${s.source}，${when(s.observed_at)}）`).join('；')}</span></>}
          </p>
        )}
      </section>

      <Breakdown id="pf-offer" title="依探索商品" rows={report.by_offer} hidden={report.suppressed.offer} />
      <Breakdown id="pf-copy" title="依 Copy Studio 文案（sub_id 填文案編號時）" rows={report.by_copy} hidden={report.suppressed.copy} />

      {canWrite && (
        <section aria-labelledby="pf-import" style={{ marginTop: 'var(--sp-5)' }}>
          <h2 id="pf-import">匯入成效報表</h2>
          <p className="tiny muted">欄位（依序）：<code className="code-wrap">{CONVERSION_HEADERS.join(',')}</code>。record_type 是 transaction（訂單項目）或 adjustment（調整）；
            佣金不知道就留空（不要填 0）；調整的 commission 可以是負數，reason 是 refund／cancel／clawback／correction；sub_id 可填 Copy Studio 文案編號。</p>
          {csvProviders.length === 0 ? <p className="small muted">目前沒有可匯入的平台。</p> : <ConversionForm workspace={ws} providers={csvProviders} headers={CONVERSION_HEADERS.join(',')} />}
          <h3 style={{ marginTop: 'var(--sp-4)' }}>匯入紀錄</h3>
          {imports.length === 0 ? <p className="small muted">還沒有匯入。</p> : (
            <ul className="cost-list">{imports.map((i) => (
              <li key={i.id}>
                <span className="small">{pname(i.provider_code)}・新增 {i.inserted_count}・狀態更新 {i.updated_count}・重複 {i.duplicate_count}・調整 {i.adjusted_count}・{i.state === 'rolled_back' ? '已回滾' : '有效'}<br />
                  <span className="tiny muted">{when(i.created_at)}</span></span>
                {latestActive.get(i.provider_code) === i.id && (
                  <form action={performanceAction}><input type="hidden" name="workspace" value={ws} /><input type="hidden" name="op" value="rollback" /><input type="hidden" name="id" value={i.id} />
                    <button className="btn btn-outline btn-sm" type="submit" aria-label={`回滾 ${pname(i.provider_code)} 最新一次匯入`}>回滾</button></form>
                )}
              </li>
            ))}</ul>
          )}
        </section>
      )}

      <section aria-labelledby="pf-fx" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="pf-fx">匯率快照</h2>
        <p className="tiny muted">系統不會自動抓匯率。請記下你採用的匯率、來源與時間；報表用期間結束前最新的一筆。</p>
        {canWrite && (
          <form action={performanceAction} className="radar-facts-form">
            <input type="hidden" name="workspace" value={ws} /><input type="hidden" name="op" value="fx" />
            <label className="small">從幣別<input name="fx_from" required maxLength={3} placeholder="USD" /></label>
            <label className="small">到幣別<input name="fx_to" required maxLength={3} defaultValue="TWD" /></label>
            <label className="small">匯率（1 單位可換）<input name="rate" required inputMode="decimal" placeholder="例如 32.15" /></label>
            <label className="small">觀測時間（台北）<input name="observed_at" type="datetime-local" required /></label>
            <label className="small">來源<input name="source" required maxLength={80} placeholder="例如：臺灣銀行牌告即期賣出" /></label>
            <label className="small">來源連結（選填）<input name="source_url" type="url" maxLength={500} placeholder="https://…" /></label>
            <button className="btn btn-outline btn-sm" type="submit">記錄匯率</button>
          </form>
        )}
        {fx.length === 0 ? <p className="small muted">還沒有匯率快照。</p> : (
          <ul className="cost-list">{fx.map((f) => (
            <li key={f.id}><span className="small">1 {f.from_currency} = {Number(f.rate)} {f.to_currency}・{f.source}</span><span className="tiny muted">{when(f.observed_at)}</span></li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
