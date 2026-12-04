
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { listAccounts, listImports } from '@sr/affiliate';
import { affiliateSummary } from '@sr/analytics';
import { MODULES, unreadNotificationCount } from '@sr/core';
import { SAMPLE_REPORT_OFFICIAL_1, SAMPLE_REPORT_OFFICIAL_2, withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { money, when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { ImportForm } from './ImportForm.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin 成效' };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ workspace?: string }> }) {
  if (!devAuthEnabled()) {
    return <div className="wrap page-pad"><h1>Admin</h1><p className="notice">正式身分驗證（SnowRealm Identity OIDC）尚未接入（BLOCKED, SR-002）。開發環境請設定 DEV_AUTH=1。</p></div>;
  }
  const session = await getSession();
  if (!session) {
    return (
      <div className="wrap page-pad">
        <h1>Admin</h1>
        <p className="muted">開發用合成身分登入（不是正式登入；不使用真實個資）。</p>
        <div className="row">
          <a className="btn btn-ink" href="/dev/login?as=official">以「官方營運（合成）」登入</a>
          <a className="btn btn-outline" href="/dev/login?as=creatorB">以「創作者 B（合成）」登入</a>
          <a className="btn btn-outline" href="/dev/login?as=buyer">以「買家（合成）」登入</a>
        </div>
      </div>
    );
  }

  const ws = (await searchParams).workspace;
  const m = (ws && session.memberships.find((x) => x.tenant_slug === ws)) || session.memberships[0];
  if (!m) {
    return (
      <div className="wrap page-pad">
        <h1>Admin</h1>
        <p className="notice">{session.user.display_name} 沒有任何工作空間的權限（權限不足）。買家帳號不能讀取租戶報表。</p>
        <a className="btn btn-outline btn-sm" href="/dev/logout">登出</a>
      </div>
    );
  }

  const ctx = { tenantId: m.tenant_id, userId: session.user.id };
  const { summary, accounts, imports, unread } = await withTenant(await getDb(), ctx, async (q) => ({
    summary: await affiliateSummary(q), accounts: await listAccounts(q), imports: await listImports(q), unread: await unreadNotificationCount(q),
  }));
  const isOwner = m.role_key === 'owner';
  // DLQ alert (SPEC §21): dead-lettered events need a person; shown to the official workspace only
  const deadEvents = m.kind === 'official'
    ? Number((await (await getDb()).query<{ n: number }>(`select count(*)::int as n from outbox where state = 'dead'`)).rows[0]?.n ?? 0) : 0;
  const samples = m.kind === 'official'
    ? [{ label: '合成報表 #1', csv: SAMPLE_REPORT_OFFICIAL_1 }, { label: '合成報表 #2（狀態更新）', csv: SAMPLE_REPORT_OFFICIAL_2 }]
    : [];

  return (
    <div className="wrap page-pad">
      <div className="row spread">
        <div>
          <span className="tiny muted">工作空間 · {m.kind === 'official' ? '官方租戶' : '創作者租戶'} · 角色 {m.role_key}</span>
          <h1 style={{ margin: 0 }}>{m.tenant_name}</h1>
        </div>
        <div className="row small">
          {session.memberships.length > 1 && session.memberships.map((x) => (
            <Link key={x.tenant_slug} href={`${adminRoot()}?workspace=${x.tenant_slug}`} className="chip" aria-current={x.tenant_slug === m.tenant_slug}>{x.tenant_name}</Link>
          ))}
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/notifications?workspace=${m.tenant_slug}`} aria-label={unread ? `通知（${unread} 則未讀）` : '通知'}>通知{unread > 0 && <span className="badge-count">{unread}</span>}</Link>
          <Link className="btn btn-ink btn-sm" href={`${adminRoot()}/content?workspace=${m.tenant_slug}`}>內容管理</Link>
          {isOwner && <Link className="btn btn-ink btn-sm" href={`${adminRoot()}/site?workspace=${m.tenant_slug}`}>品牌站</Link>}
          <Link className="btn btn-ink btn-sm" href={`${adminRoot()}/academy?workspace=${m.tenant_slug}`}>創作者學院</Link>
          <Link className="btn btn-ink btn-sm" href={`${adminRoot()}/studio?workspace=${m.tenant_slug}`}>Studio</Link>
          <Link className="btn btn-ink btn-sm" href={`${adminRoot()}/copy?workspace=${m.tenant_slug}`}>Copy Studio 文案</Link>
          <Link className="btn btn-ink btn-sm" href={`${adminRoot()}/product-radar?workspace=${m.tenant_slug}`}>Product Radar 商品探索</Link>
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/seo")}>SEO・GEO・AEO</Link>}
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/radar")}>Market Radar</Link>}
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/privacy")}>隱私請求</Link>}
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/outbox")}>事件投遞</Link>}
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/sites")}>品牌站治理</Link>}
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/product-radar/providers")}>商品探索平台管理</Link>}
          {m.tenant_slug === 'snowrealm-official' && <Link className="btn btn-ink btn-sm" href={adminPath("/admin/retention")}>資料保存</Link>}
          <span className="muted">{session.user.display_name}</span>
          <a className="btn btn-outline btn-sm" href="/dev/logout">登出</a>
        </div>
      </div>
      {deadEvents > 0 && (
        <p className="notice err" role="alert" style={{ marginTop: 12 }}>
          失敗佇列有 {deadEvents} 筆事件，已停止自動重試，需要人工處理。<Link href={adminPath("/admin/outbox?tab=dead")}><u>前往事件投遞</u></Link>
        </p>
      )}

      <section className="section" style={{ paddingTop: 24 }}>
        <div className="section-head"><h2>聯盟成效</h2><span className="tiny muted">點擊來自本站事件；轉換與佣金來自外部報表；兩者不相加。金額不跨幣別換算。</span></div>
        {summary.by_currency.length === 0 && summary.clicks === 0 ? (
          <div className="empty">尚無資料。先到商品頁點擊「前往購買」，再匯入報表。</div>
        ) : (
          <>
            <div className="stats">
              <div className="stat"><div className="v">{summary.clicks}</div><div className="k">本站外連點擊</div></div>
              <div className="stat"><div className="v unknown">未追蹤</div><div className="k">CTR（尚無曝光事件）</div></div>
              {summary.by_currency.map((c) => (
                <div key={c.currency} style={{ display: 'contents' }}>
                  <div className="stat"><div className="v">{c.matched_conversions}</div><div className="k">已歸因轉換（{c.currency}）</div></div>
                  <div className="stat"><div className="v">{money(c.net_confirmed_commission_minor, c.currency)}</div><div className="k">確認佣金淨額（含退佣）</div></div>
                  <div className="stat"><div className="v">{c.epc_minor === null ? '—' : money(c.epc_minor, c.currency)}</div><div className="k">EPC（已歸因確認佣金 ÷ 點擊）</div></div>
                </div>
              ))}
            </div>
            {summary.by_currency.map((c) => (
              <div key={c.currency} className="table-wrap" style={{ marginTop: 16 }} tabIndex={0} role="region" aria-label={`${c.currency} 佣金明細`}>
                <table className="data">
                  <thead><tr><th>{c.currency}</th><th className="num">轉換數</th><th className="num">確認佣金淨額</th></tr></thead>
                  <tbody>
                    <tr><td>已歸因（matched）</td><td className="num">{c.matched_conversions}</td><td className="num">{money(c.matched_net_confirmed_minor, c.currency)}</td></tr>
                    <tr><td>未知歸因（unknown，不強行匹配）</td><td className="num">{c.unknown_conversions}</td><td className="num">{money(c.unknown_net_confirmed_minor, c.currency)}</td></tr>
                    <tr><td>確認佣金（調整前）</td><td className="num">—</td><td className="num">{money(c.confirmed_commission_minor, c.currency)}</td></tr>
                    <tr><td>退佣／調整</td><td className="num">—</td><td className="num">{money(c.adjustments_minor, c.currency)}</td></tr>
                    <tr><td>待確認佣金（pending，未計入）</td><td className="num">—</td><td className="num">{money(c.pending_commission_minor, c.currency)}</td></tr>
                  </tbody>
                </table>
              </div>
            ))}
          </>
        )}
      </section>

      <section className="section">
        <div className="section-head"><h2>連結成效</h2><span className="tiny muted">只顯示本工作空間自己的連結</span></div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="連結成效">
          <table className="data">
            <thead><tr><th>商品</th><th>商城</th><th className="num">點擊</th><th className="num">轉換</th><th>連結 ID</th></tr></thead>
            <tbody>
              {summary.by_link.map((l) => (
                <tr key={l.link_id}><td>{l.product} <span className="muted small">{l.variant}</span></td><td>{l.merchant}</td><td className="num">{l.clicks}</td><td className="num">{l.matched_conversions}</td><td className="mono muted">{l.link_id.slice(-6)}</td></tr>
              ))}
              {summary.by_link.length === 0 && <tr><td colSpan={5} className="muted">尚無連結</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <div className="section-head"><h2>匯入外部報表</h2><span className="badge warn">mock adapter · 合成資料</span></div>
        {isOwner && accounts.length > 0 ? (
          <ImportForm workspace={m.tenant_slug} accounts={accounts} samples={samples} />
        ) : <div className="empty">{accounts.length === 0 ? '尚未連接聯盟帳號。' : '你的角色沒有匯入權限（affiliate:import）。'}</div>}
      </section>

      <section className="section">
        <div className="section-head"><h2>匯入紀錄</h2></div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="匯入紀錄">
          <table className="data">
            <thead><tr><th>時間</th><th>期間</th><th className="num">列數</th><th className="num">新增</th><th className="num">更新</th><th className="num">重複</th><th className="num">調整</th><th className="num">未知</th></tr></thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id}><td>{when(i.created_at)}</td><td>{i.period_start} – {i.period_end}</td><td className="num">{i.row_count}</td><td className="num">{i.inserted_count}</td><td className="num">{i.updated_count}</td><td className="num">{i.duplicate_count}</td><td className="num">{i.adjusted_count}</td><td className="num">{i.unknown_count}</td></tr>
              ))}
              {imports.length === 0 && <tr><td colSpan={8} className="muted">尚無匯入</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <div className="section-head"><h2>模組狀態</h2><span className="tiny muted">planned 模組不掛載任何路由（fail closed）</span></div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="模組狀態">
          <table className="data">
            <thead><tr><th>模組</th><th>版本</th><th>階段</th><th>狀態</th><th>負責線</th></tr></thead>
            <tbody>
              {MODULES.map((mod) => (
                <tr key={mod.id}><td className="mono">{mod.id}</td><td className="mono">{mod.version}</td><td>{mod.phase}</td><td><span className={`badge ${mod.status === 'enabled' ? 'ok' : ''}`}>{mod.status}</span></td><td>{mod.owner}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
