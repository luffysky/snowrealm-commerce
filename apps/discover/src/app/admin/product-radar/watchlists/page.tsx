
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { formatMinor } from '@sr/contracts/money';
import { withTenant, withUser } from '@sr/db';
import { FACTOR_LABEL, listWatchlists, MIN_COVERAGE, WEIGHTS, type Factor } from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { watchlistAction } from '../actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '候選清單・Product Radar', robots: { index: false, follow: false } };

const FACTORS = Object.keys(WEIGHTS) as Factor[];

/** PR-UI-04 watchlists with the PR-007 opportunity score breakdown and the hand-off to Copy Studio. */
export default async function Watchlists({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>候選清單</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:read')) return <div className="wrap page-pad"><h1>候選清單</h1><p className="notice">你的角色沒有「檢視商品探索結果」權限。</p></div>;
  const lists = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, (q) => listWatchlists(q));
  const ws = m.tenant_slug;
  const canWrite = perms.has('radar:write'), canDraft = perms.has('copy:edit');
  const hidden = (extra: Record<string, string>) => <>{Object.entries({ workspace: ws, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${ws}`}>Product Radar</Link> / 候選清單</span>
      <h1 style={{ margin: 0 }}>候選清單</h1>
      <p className="small muted" style={{ marginTop: 6 }}>
        商機分數只用來排你自己的研究順序（買家看到的推薦不依分數或佣金）。六項：{FACTORS.map((f) => `${FACTOR_LABEL[f]} ${WEIGHTS[f]}%`).join('、')}；
        缺的資料不當 0，已知資料不到 {MIN_COVERAGE}% 只列為「研究候選」。需求與競爭目前沒有可用的資料來源，可以自己填並寫下依據。
      </p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
      {canWrite && (
        <form action={watchlistAction} className="mod-actions" style={{ marginTop: 12 }}>{hidden({ op: 'create' })}
          <input name="name" required maxLength={60} placeholder="新清單名稱（例如：桌搭短影音）" aria-label="新清單名稱" style={{ flex: '1 1 240px' }} />
          <button className="btn btn-outline btn-sm" type="submit">建立清單</button>
        </form>
      )}
      {lists.length === 0 ? <div className="empty" style={{ marginTop: 16 }}>還沒有候選清單。在探索結果勾選商品後加入。</div> : lists.map((l) => (
        <section key={l.id} className="panel box stack watchlist" aria-labelledby={`wl-${l.id}`}>
          <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h2 id={`wl-${l.id}`} style={{ margin: 0 }}>{l.name} <span className="tiny muted">（{l.items.length} 筆，依分數排序）</span></h2>
            <span className="mod-actions">
              {canDraft && l.items.length > 0 && (
                <form action={watchlistAction}>{hidden({ op: 'draft' })}{l.items.slice(0, 20).map((i) => <input key={i.offer_id} type="hidden" name="offers" value={i.offer_id} />)}
                  <button className="btn btn-ink btn-sm" type="submit">整份清單產生文案草稿</button></form>
              )}
              {canWrite && <form action={watchlistAction}>{hidden({ op: 'delete', list: l.id })}<button className="btn btn-outline btn-sm" type="submit" aria-label={`刪除清單：${l.name}`}>刪除清單</button></form>}
            </span>
          </div>
          {l.items.length === 0 ? <p className="small muted" style={{ margin: 0 }}>清單是空的。</p> : (
            <ul className="watch-items">
              {l.items.map((i) => (
                <li key={i.offer_id}>
                  <div className="row spread" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <b>{i.title}{i.synthetic && <span className="tag tag-sage" style={{ marginLeft: 6 }}>合成</span>}</b>
                    <span className="small">
                      {i.score?.score != null ? <>商機分數 <b>{i.score.score}</b></> : <span className="unknown">研究候選</span>}
                      <span className="tiny muted">（資料 {i.score?.coverage ?? 0}%）</span>
                    </span>
                  </div>
                  <span className="tiny muted">{i.provider_name}・價格 {i.price_minor === null ? '未知' : formatMinor(i.price_minor, i.currency!)}・佣金 {i.commission_rate === null ? '未知' : `${Math.round(i.commission_rate * 1000) / 10}%（未驗證不計分）`}
                    {i.tags.length > 0 && `・標籤：${i.tags.join('、')}`}</span>
                  {i.note && <p className="small" style={{ margin: 0 }}>{i.note}</p>}
                  <details className="watch-detail">
                    <summary className="small">分數明細與調整</summary>
                    <table className="data score-table">
                      <caption className="sr-only">{i.title} 的商機分數明細</caption>
                      <thead><tr><th scope="col">項目（權重）</th><th scope="col">分數</th><th scope="col">依據</th></tr></thead>
                      <tbody>{FACTORS.map((f) => {
                        const r = i.score?.factors[f];
                        return <tr key={f}><th scope="row">{FACTOR_LABEL[f]}（{WEIGHTS[f]}%）</th><td>{r?.value ?? <span className="unknown">未知</span>}</td><td className="tiny">{r?.why ?? '—'}</td></tr>;
                      })}</tbody>
                    </table>
                    <p className="tiny muted" style={{ margin: 0 }}>{i.score?.reason}</p>
                    {canWrite && (['demand', 'competition'] as const).map((f) => {
                      const cur = i.inputs.find((x) => x.factor === f);
                      return (
                        <form key={f} action={watchlistAction} className="mod-actions">{hidden({ op: 'input', offer: i.offer_id, factor: f })}
                          <label className="small radar-inline">{f === 'demand' ? '需求（0–100）' : '競爭程度（0–100，越高越激烈）'}
                            <input name="value" type="number" min={0} max={100} defaultValue={cur?.value ?? ''} style={{ width: 80 }} /></label>
                          <input name="evidence" maxLength={300} defaultValue={cur?.evidence ?? ''} placeholder="依據（必填，例如：Market Radar 觀測 2026-11）" aria-label={`${FACTOR_LABEL[f]}的依據`} style={{ flex: '1 1 220px' }} />
                          <button className="btn btn-outline btn-sm" type="submit">{cur ? '更新' : '填入'}</button>
                        </form>
                      );
                    })}
                    {canWrite && (
                      <form action={watchlistAction} className="mod-actions">{hidden({ op: 'edit', list: l.id, offer: i.offer_id })}
                        <input name="tags" defaultValue={i.tags.join('、')} placeholder="標籤" aria-label="標籤" style={{ flex: '1 1 160px' }} />
                        <input name="note" defaultValue={i.note} maxLength={500} placeholder="備註" aria-label="備註" style={{ flex: '2 1 220px' }} />
                        <button className="btn btn-outline btn-sm" type="submit">儲存標籤與備註</button>
                      </form>
                    )}
                  </details>
                  <span className="mod-actions">
                    {canDraft && <form action={watchlistAction}>{hidden({ op: 'draft' })}<input type="hidden" name="offers" value={i.offer_id} />
                      <button className="btn btn-outline btn-sm" type="submit" aria-label={`為「${i.title}」產生文案草稿`}>產生文案草稿</button></form>}
                    {canWrite && <form action={watchlistAction}>{hidden({ op: 'remove', list: l.id, offer: i.offer_id })}
                      <button className="btn btn-outline btn-sm" type="submit" aria-label={`從清單移除：${i.title}`}>移除</button></form>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
