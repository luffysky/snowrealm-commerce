
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { ExternalLink, FlaskConical, Radar, Search } from 'lucide-react';
import { formatMinor } from '@sr/contracts/money';
import { withTenant, withUser } from '@sr/db';
import { CAPABILITY_LABEL, ELIGIBILITY_LABEL, listOffers, listProviders, listSearchJobs, listSeeds, listWatchlists, type Capability } from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { radarBulk, radarPlan, radarSearch } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Product Radar 商品探索', robots: { index: false, follow: false } };

const CAP_STATUS = { enabled: '可用', auth_required: '需授權', unsupported: '不支援' } as const;
const JOB_STATE: Record<string, string> = { succeeded: '完成', partial_success: '部分完成', failed: '失敗', running: '執行中', queued: '排隊中', cancelled: '已取消' };
const STOCK: Record<string, string> = { in_stock: '有庫存', out_of_stock: '缺貨', unknown: '庫存未知' };
const CAPS: Capability[] = ['search', 'create_link', 'import_feed', 'fetch_conversions', 'manual_csv'];

/** Product Radar desk (Addendum V1.2.1 PR-UI-01/02/06/10 in one page for now). Everything is the workspace's own data. */
export default async function ProductRadar({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>Product Radar 商品探索</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:read')) return <div className="wrap page-pad"><h1>Product Radar 商品探索</h1><p className="notice">你的角色沒有「檢視商品探索結果」權限。</p></div>;
  const min = sp.min ? Number(sp.min) / 100 : null;
  const { providers, offers, jobs, seeds, lists } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    providers: await listProviders(q),
    offers: await listOffers(q, { keywords: sp.q, minCommissionRate: min, includeUnknownCommission: sp.unknown !== 'off', maxPrice: sp.max ? Number(sp.max) : null,
      cursor: sp.cursor ?? null, limit: 30 }),
    jobs: await listSearchJobs(q, 5), seeds: await listSeeds(q), lists: (await listWatchlists(q)).map((l) => ({ id: l.id, name: l.name })),
  }));
  const job = sp.job ? jobs.find((j) => j.id === sp.job) : null;
  const ws = m.tenant_slug;
  const pct = (r: number | null) => (r === null ? null : `${Math.round(r * 1000) / 10}%`);

  return (
    <div className="wrap page-pad radar-desk">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / Product Radar</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <h1 style={{ margin: 0 }}><Radar size={26} aria-hidden="true" style={{ verticalAlign: '-4px', marginRight: 8 }} />Product Radar 商品探索</h1>
        <span className="mod-actions">
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/product-radar/watchlists?workspace=${ws}`}>候選清單（{lists.length}）</Link>
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/product-radar/schedules?workspace=${ws}`}>定時搜尋</Link>
          <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/product-radar/performance?workspace=${ws}`}>成效</Link>
          <a className="btn btn-outline btn-sm" href={`/api/v1/product-radar/offers/export?${new URLSearchParams({ workspace: ws, ...(sp.q ? { q: sp.q } : {}) })}`} download>匯出 CSV</a>
          {perms.has('radar:write') && <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/product-radar/import?workspace=${ws}`}>手動 CSV 匯入</Link>}
          {m.kind === 'official' && perms.has('radar:admin') && <Link className="btn btn-outline btn-sm" href={adminPath("/admin/product-radar/providers")}>平台管理（官方）</Link>}
          {m.kind === 'official' && perms.has('radar:admin') && <Link className="btn btn-outline btn-sm" href={adminPath("/admin/product-radar/ops")}>營運總覽（官方）</Link>}
        </span>
      </div>
      <p className="notice" style={{ marginTop: 8 }}>目前只有「模擬平台」能搜尋（固定合成資料，不能轉鏈、不能公開、不計佣金）。真實平台要等你本人的帳號通過各平台審核並取得 API 授權；在那之前資格一律標「未知」。探索結果只在這個工作空間，不會進入公開比價。</p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
      {sp.plan && <p className="notice small" style={{ marginTop: 8 }}><b>解讀：</b>{sp.plan}{sp.q ? `；關鍵字「${sp.q}」` : ''}</p>}
      {job && (
        <p className={`notice ${job.state === 'failed' ? 'err' : 'ok'}`} role="status">
          搜尋「{job.query.keywords}」{JOB_STATE[job.state] ?? job.state}：找到 {job.result_count} 筆
          {job.provider_errors.length > 0 && <>；未執行：{job.provider_errors.map((e) => `${providers.find((p) => p.code === e.provider)?.name ?? e.provider}（${e.message}）`).join('、')}</>}
        </p>
      )}

      {perms.has('radar:search') && (
        <form action={radarPlan} className="panel box stack radar-search" aria-labelledby="rp-h">
          <h2 id="rp-h" style={{ margin: 0 }}>用一句話描述</h2>
          <input type="hidden" name="workspace" value={ws} /><input type="hidden" name="key" value={`plan-${randomUUID()}`} />
          <div className="mod-actions">
            <label className="sr-only" htmlFor="rp-s">想找的商品</label>
            <input id="rp-s" name="sentence" required maxLength={300} placeholder="例如：幫我找 2000 元以內的機械鍵盤，佣金 3% 以上" style={{ flex: '1 1 320px' }} />
            <button className="btn btn-outline btn-sm" type="submit">解讀並搜尋</button>
          </div>
          <span className="tiny muted">規則式解讀（不需要 AI 金鑰）：看得懂的市場、預算、佣金門檻、關鍵字會填進搜尋；看不懂的不會猜。</span>
        </form>
      )}
      {perms.has('radar:search') && (
        <form action={radarSearch} className="panel box stack radar-search" aria-labelledby="rs-h">
          <h2 id="rs-h" style={{ margin: 0 }}><Search size={18} aria-hidden="true" /> 探索搜尋</h2>
          <input type="hidden" name="workspace" value={ws} /><input type="hidden" name="key" value={`ui-${randomUUID()}`} />
          <div className="mod-actions">
            <label className="sr-only" htmlFor="rs-k">關鍵字</label>
            <input id="rs-k" name="keywords" required maxLength={100} defaultValue={sp.q ?? ''} placeholder="例如：桌面好物、氮化鎵充電器、機械鍵盤" style={{ flex: '1 1 260px' }} />
            <select name="market" aria-label="市場" defaultValue="TW"><option value="TW">台灣</option><option value="CN">中國大陸</option><option value="GLOBAL">國際</option></select>
            <label className="small row" style={{ gap: 6, alignItems: 'center' }}>最低佣金率
              <input name="min" type="number" min={0} max={100} step={0.5} defaultValue={sp.min ?? ''} style={{ width: 80 }} aria-label="最低佣金率（%）" />%</label>
            <label className="small row" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" name="unknown" defaultChecked={sp.unknown !== 'off'} style={{ width: 'auto' }} />包含佣金未知</label>
          </div>
          <fieldset className="radar-providers"><legend className="tiny muted">平台（沒有授權的會列出原因，不會執行）</legend>
            {providers.map((p) => (
              <label key={p.code} className="small"><input type="checkbox" name="providers" value={p.code} defaultChecked={p.kind === 'mock'} />{p.name}
                <span className={`tiny ${p.capabilities.search === 'enabled' && p.enabled ? '' : 'muted'}`}>・{p.capabilities.search === 'enabled' && p.enabled ? '可搜尋' : CAP_STATUS[p.capabilities.search] ?? '—'}</span></label>
            ))}
          </fieldset>
          <button className="btn btn-ink btn-sm" type="submit" style={{ justifySelf: 'start' }}>搜尋</button>
        </form>
      )}

      <section aria-labelledby="res-h" style={{ marginTop: 'var(--sp-5)' }}>
        {sp.q && perms.has('radar:write') && <p className="small" style={{ margin: '0 0 8px' }}><Link href={`${adminRoot()}/product-radar/schedules?workspace=${ws}&q=${encodeURIComponent(sp.q)}`}><u>把「{sp.q}」設成定時搜尋</u></Link></p>}
        <h2 id="res-h">探索結果 <span className="tiny muted">（{sp.q ? `「${sp.q}」` : '全部'}{sp.max ? `、NT$${Number(sp.max).toLocaleString('en-US')} 以內` : ''}；未知的價格、佣金、庫存不會當成 0，也會列出）</span></h2>
        {offers.items.length === 0 ? <div className="empty">還沒有結果。用上面的搜尋或手動 CSV 匯入。</div> : (
          <form action={radarBulk}>
          <input type="hidden" name="workspace" value={ws} />
          <div className="panel box radar-bulk">
            <b className="small">勾選的商品：</b>
            {perms.has('radar:write') && <>
              <select name="list" aria-label="加入哪個候選清單" defaultValue=""><option value="">選擇候選清單</option>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
              <input name="new_list" maxLength={60} placeholder="或新清單名稱" aria-label="新候選清單名稱" />
              <input name="tags" maxLength={100} placeholder="標籤（用逗號分隔）" aria-label="標籤" />
              <button className="btn btn-outline btn-sm" type="submit" name="op" value="watch">加入候選清單</button>
            </>}
            {perms.has('copy:edit') && <button className="btn btn-ink btn-sm" type="submit" name="op" value="draft">產生商品文案草稿</button>}
            <span className="tiny muted">商機分數只給你自己排序用，買家看到的推薦不依分數或佣金排序。</span>
          </div>
          <ul className="radar-offers">
            {offers.items.map((o) => (
              <li key={o.id} className="panel box">
                <div className="row spread" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <label className="radar-pick"><input type="checkbox" name="offers" value={o.id} /><b>{o.title}</b></label>
                  {o.synthetic ? <span className="tag tag-sage"><FlaskConical size={12} aria-hidden="true" />合成測試資料</span> : <span className="tiny muted">{o.rights === 'user_provided' ? '本人匯入的資料' : o.rights}</span>}
                </div>
                <dl className="radar-facts">
                  <div><dt>平台</dt><dd>{o.provider_name}</dd></div>
                  <div><dt>價格</dt><dd>{o.price_minor === null ? <span className="unknown">未知</span> : <>{formatMinor(o.price_minor, o.currency!)}<span className="tiny muted">（{when(o.price_observed_at!)}）</span>{o.stale && <span className="tag tag-gold" style={{ marginLeft: 4 }}>待更新</span>}</>}</dd></div>
                  <div><dt>佣金</dt><dd>{o.commission_rate === null ? <span className="unknown">未知</span> : <>{pct(o.commission_rate)}{!o.commission_verified && <span className="tiny muted">（未驗證）</span>}</>}</dd></div>
                  <div><dt>庫存</dt><dd>{o.stock_status === 'unknown' ? <span className="unknown">未知</span> : STOCK[o.stock_status]}</dd></div>
                  <div><dt>候選</dt><dd>{o.seed_code ?? '—'}</dd></div>
                  <div><dt>商機分數</dt><dd>{o.coverage === null ? <span className="unknown">未計算</span> : o.score === null ? <span className="unknown" title={o.score_reason ?? ''}>研究候選（資料 {o.coverage}%）</span> : <>{o.score}<span className="tiny muted">（資料 {o.coverage}%）</span></>}</dd></div>
                </dl>
                <div className="mod-actions">
                  <Link className="btn btn-outline btn-sm" href={`${adminRoot()}/product-radar/offers/${o.id}?workspace=${ws}`} aria-label={`查看詳情：${o.title}`}>詳情、報價與同類比較</Link>
                  <button className="btn btn-outline btn-sm" type="button" disabled title={o.synthetic ? '合成測試資料不能轉鏈' : '官方轉鏈需要平台授權'}>轉鏈（{o.synthetic ? '合成資料不可轉鏈' : '需平台授權'}）</button>
                  {o.source_url && <a className="small" href={o.source_url} rel="nofollow noopener noreferrer" target="_blank">來源 <ExternalLink size={12} aria-hidden="true" /></a>}
                  <span className="tiny muted">更新 {when(o.fetched_at)}</span>
                </div>
              </li>
            ))}
          </ul>
          </form>
        )}
        {offers.next_cursor && <p><Link className="btn btn-outline btn-sm" href={`${adminRoot()}/product-radar?${new URLSearchParams({ workspace: ws, ...(sp.q ? { q: sp.q } : {}), cursor: offers.next_cursor })}`}>下一頁</Link></p>}
      </section>

      {seeds.length > 0 && (
        <section aria-labelledby="seed-h" style={{ marginTop: 'var(--sp-5)' }}>
          <h2 id="seed-h">選品候選（研究任務池）</h2>
          <p className="small muted">編輯部提出的研究方向，不是已驗證的商品、報價或合作品牌。下面的搜尋入口不含追蹤 ID，也不保證有分潤。</p>
          <ul className="radar-seeds">
            {seeds.map((s) => (
              <li key={s.id} className="panel box">
                <b className="small">{s.seed_code}・{s.category}</b>
                <span className="tiny muted">候選品牌：{s.brand_candidates.join('、')}・比較：{s.spec_dimensions.join('、')}</span>
                <span className="tiny muted">內容方向：{s.content_angles.join('、')}・狀態：待研究・已找到 {s.offers} 筆</span>
                <span className="radar-entries">
                  {s.search_entries.map((e) => e.url
                    ? <a key={e.label} className="tiny" href={e.url} rel="nofollow noopener noreferrer" target="_blank">{e.label} <ExternalLink size={11} aria-hidden="true" /></a>
                    : <span key={e.label} className="tiny muted" title={e.note}>{e.label}（{e.note}）</span>)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="prov-h" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="prov-h">平台與能力（政策閘門）</h2>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="平台能力表">
          <table className="data radar-matrix">
            <thead><tr><th scope="col">平台</th><th scope="col">市場</th><th scope="col">資格</th>{CAPS.map((c) => <th key={c} scope="col">{CAPABILITY_LABEL[c]}</th>)}</tr></thead>
            <tbody>{providers.map((p) => (
              <tr key={p.code}>
                <th scope="row">{p.official_url ? <a href={p.official_url} rel="nofollow noopener noreferrer" target="_blank">{p.name}</a> : p.name}<br /><span className="tiny muted">{p.eligibility_note}</span></th>
                <td>{p.market}</td>
                <td><span className={p.eligibility === 'VERIFIED' ? '' : 'unknown'}>{ELIGIBILITY_LABEL[p.eligibility]}</span>{!p.enabled && <><br /><span className="tiny muted">未啟用</span></>}</td>
                {CAPS.map((c) => <td key={c} className={`cap-${p.capabilities[c]}`}>{CAP_STATUS[p.capabilities[c]] ?? '—'}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      {jobs.length > 0 && (
        <section aria-labelledby="job-h" style={{ marginTop: 'var(--sp-5)' }}>
          <h2 id="job-h">最近的搜尋任務</h2>
          <ul className="cost-list">{jobs.map((j) => (
            <li key={j.id}><span>「{j.query.keywords}」・{JOB_STATE[j.state] ?? j.state}・{j.result_count} 筆{j.provider_errors.length ? `・${j.provider_errors.length} 個平台未執行` : ''}</span><span className="tiny muted">{when(j.created_at)}</span></li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
