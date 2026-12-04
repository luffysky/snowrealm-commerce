
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withTenant, withUser } from '@sr/db';
import { BLOCK_TYPES, getOwnSite, listSiteVersions, MAX_BLOCKS, SITE_LIMITS, SITE_THEMES } from '@sr/sites';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { SortableList } from '@/components/client/SortableList.tsx';
import { siteAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '品牌站', robots: { index: false, follow: false } };

const STATUS = { draft: '草稿（未公開）', published: '已公開', suspended: '已被平台暫停', archived: '已封存' } as const;

export default async function SiteAdmin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>品牌站</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('site:manage')) return <div className="wrap page-pad"><h1>品牌站</h1><p className="notice">你的角色沒有「管理站點」權限。</p></div>;
  const { site, versions, products } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    site: await getOwnSite(q), versions: await listSiteVersions(q),
    products: (await q.query<{ id: string; name: string }>(`select id, name from products where status = 'published' order by name`)).rows,
  }));
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const v = site ?? { slug: m.tenant_slug, title: m.tenant_name.slice(0, SITE_LIMITS.title), tagline: '', about: '', theme: 'forest' as const, seo_description: '' };

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / 品牌站</span>
      <h1 style={{ margin: 0 }}>品牌站</h1>
      <p className="small muted" style={{ marginTop: 6 }}>公開網址 <code>/c/{v.slug}</code>。編輯的是草稿，按「發布」後讀者才會看到新版本。只接受純文字：網址、HTML 會被移除；商品請用你自己的聯盟連結加入推薦。</p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}
      {site && (
        <p className="small" style={{ marginTop: 12 }}>
          狀態：<b>{STATUS[site.status]}</b>
          {site.published_version > 0 && <>・目前公開版本 v{site.published_version}{site.published_at && `（${when(site.published_at)}）`}</>}
          {site.has_unpublished_changes && site.published_version > 0 && <>・<span style={{ color: 'var(--warn)' }}>有尚未發布的修改</span></>}
          {site.status === 'published' && <>・<Link href={`/c/${site.slug}`}><u>查看公開頁</u></Link></>}
          ・<Link href={`${adminRoot()}/site/preview?workspace=${m.tenant_slug}`}><u>預覽草稿</u></Link>
        </p>
      )}
      {site?.status === 'suspended' && <p className="notice err" style={{ marginTop: 8 }}>平台暫停原因：{site.suspended_reason}</p>}
      {site && site.status !== 'suspended' && site.publish_blocker && (
        <p className={`notice ${site.review_state === 'rejected' ? 'err' : ''}`} style={{ marginTop: 8 }}>
          {site.publish_blocker}{site.review_state === 'rejected' && site.review_note && `：${site.review_note}`}
          {site.review_state === 'pending' && site.review_requested_at && `（${when(site.review_requested_at)} 送審）`}
        </p>
      )}
      {site && site.review_state === 'approved' && site.published_version === 0 && site.can_publish && (
        <p className="notice ok" style={{ marginTop: 8 }}>平台審核已通過{site.review_note ? `：${site.review_note}` : ''}，可以發布。</p>
      )}

      <form action={siteAction} className="panel box stack" style={{ marginTop: 16, maxWidth: 720 }}>
        <input type="hidden" name="workspace" value={m.tenant_slug} />
        <label className="stack" style={{ gap: 4 }}><b className="small">網址代稱{site && '（建立後不能修改）'}</b>
          <input name="slug" defaultValue={v.slug} readOnly={!!site} pattern="[a-z0-9][a-z0-9\-]{1,62}" required /></label>
        <label className="stack" style={{ gap: 4 }}><b className="small">站名</b>
          <input name="title" defaultValue={v.title} maxLength={SITE_LIMITS.title} required /></label>
        <label className="stack" style={{ gap: 4 }}><b className="small">一句話介紹</b>
          <input name="tagline" defaultValue={v.tagline} maxLength={SITE_LIMITS.tagline} /></label>
        <label className="stack" style={{ gap: 4 }}><b className="small">關於（最多 {SITE_LIMITS.about} 字）</b>
          <textarea name="about" defaultValue={v.about} maxLength={SITE_LIMITS.about} rows={5} style={{ fontFamily: 'inherit', fontSize: 14 }} /></label>
        <label className="stack" style={{ gap: 4 }}><b className="small">搜尋結果描述</b>
          <input name="seo_description" defaultValue={v.seo_description} maxLength={SITE_LIMITS.seo_description} /></label>
        <fieldset className="chip-field theme-pick"><legend className="small"><b>主題色</b></legend>
          {Object.entries(SITE_THEMES).map(([k, t]) => (
            <label key={k} className="chip" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <input type="radio" name="theme" value={k} defaultChecked={v.theme === k} /> <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: 999, background: t.accent, display: 'inline-block' }} />{t.label}
            </label>
          ))}
        </fieldset>
        <div className="mod-actions">
          <button className="btn btn-outline" type="submit" name="op" value="save">儲存草稿</button>
          {site?.verified_at && (site.published_version > 0 || site.can_publish)
            ? <button className="btn btn-ink" type="submit" name="op" value="save_publish" disabled={site.status === 'suspended'}>儲存並發布</button>
            : <button className="btn btn-ink" type="submit" name="op" value="save_submit" disabled={site?.status === 'suspended'}>儲存並送審</button>}
        </div>
      </form>
      {site?.status === 'published' && (
        <form action={siteAction} style={{ marginTop: 12 }}>
          <input type="hidden" name="workspace" value={m.tenant_slug} />
          <button className="btn btn-outline btn-sm" type="submit" name="op" value="unpublish">下架公開頁</button>
        </form>
      )}
      {site && (
        <section className="panel box stack" style={{ marginTop: 16, maxWidth: 720 }} aria-labelledby="layout-h">
          <h2 id="layout-h" style={{ margin: 0 }}>首頁版面</h2>
          <p className="tiny muted" style={{ margin: 0 }}>區塊由上到下排列，最多 {MAX_BLOCKS} 個；只能用下列區塊，不接受 HTML 或程式碼。調整後是草稿，要按「發布」才會公開。</p>
          <SortableList listLabel="首頁區塊順序" saveAction={siteAction}
            hidden={{ workspace: m.tenant_slug, op: 'block_order', hash: site.draft_hash }}
            items={site.blocks.map((b, i) => ({
              key: String(i),
              name: `${BLOCK_TYPES[b.type].label}${b.type === 'product' ? `：${productName.get(b.product_id) ?? ''}` : ''}`,
              label: (
                <><b>{BLOCK_TYPES[b.type].label}</b>
                  <span className="tiny muted">
                    {b.type === 'product' ? `・${productName.get(b.product_id) ?? '商品已下架'}${b.note ? `・「${b.note}」` : ''}`
                      : `${'title' in b && b.title ? `・標題「${b.title}」` : ''}${'limit' in b && b.limit ? `・最多 ${b.limit} 項` : ''}`}
                  </span></>
              ),
              actions: (['block_up', 'block_down', 'block_remove'] as const).map((op) => (
                <form key={op} action={siteAction}>
                  <input type="hidden" name="workspace" value={m.tenant_slug} /><input type="hidden" name="i" value={i} />
                  <button className="btn btn-outline btn-sm" type="submit" name="op" value={op}
                    disabled={(op === 'block_up' && i === 0) || (op === 'block_down' && i === site.blocks.length - 1) || (op === 'block_remove' && site.blocks.length === 1)}
                    aria-label={`${op === 'block_up' ? '上移' : op === 'block_down' ? '下移' : '移除'}第 ${i + 1} 個區塊（${BLOCK_TYPES[b.type].label}）`}>
                    {op === 'block_up' ? '上移' : op === 'block_down' ? '下移' : '移除'}
                  </button>
                </form>
              )),
            }))} />
          <form action={siteAction} className="mod-actions">
            <input type="hidden" name="workspace" value={m.tenant_slug} />
            <select name="type" aria-label="區塊類型" defaultValue="product">
              {Object.entries(BLOCK_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
            </select>
            <select name="product_id" aria-label="商品（單一商品區塊）">
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input name="note" maxLength={140} placeholder="一句話推薦（單一商品）" aria-label="一句話推薦" />
            <input name="title" maxLength={40} placeholder="區塊標題（選填）" aria-label="區塊標題" />
            <input name="limit" type="number" min={1} max={12} placeholder="最多幾項" aria-label="最多顯示幾項" style={{ flex: '0 1 110px' }} />
            <button className="btn btn-outline btn-sm" type="submit" name="op" value="block_add" disabled={site.blocks.length >= MAX_BLOCKS}>新增區塊</button>
          </form>
          <form action={siteAction}>
            <input type="hidden" name="workspace" value={m.tenant_slug} />
            {site.can_publish || site.status === 'suspended'
              ? <button className="btn btn-ink btn-sm" type="submit" name="op" value="publish" disabled={site.status === 'suspended' || !site.has_unpublished_changes}>發布目前草稿</button>
              : <button className="btn btn-ink btn-sm" type="submit" name="op" value="submit" disabled={site.review_state === 'pending'}>{site.review_state === 'pending' ? '等待審核中' : '送審目前草稿'}</button>}
          </form>
        </section>
      )}

      {site && (
        <section className="panel box stack" style={{ marginTop: 16, maxWidth: 720 }} aria-labelledby="sch-h">
          <h2 id="sch-h" style={{ margin: 0 }}>排程發布</h2>
          {site.scheduled_publish_at ? (
            <>
              <p className="small" style={{ margin: 0 }}>將在 <b>{when(site.scheduled_publish_at)}</b> 發布目前的草稿。</p>
              {site.schedule_stale && <p className="notice err" style={{ margin: 0 }}>排程後草稿又被修改，時間到時這個排程會被取消（不會發布未排程的內容）。請重新排程。</p>}
              <form action={siteAction}>
                <input type="hidden" name="workspace" value={m.tenant_slug} />
                <button className="btn btn-outline btn-sm" type="submit" name="op" value="unschedule">取消排程</button>
              </form>
            </>
          ) : (
            <>
              {site.schedule_note && <p className="notice" style={{ margin: 0 }}>上一個排程未發布：{site.schedule_note}</p>}
              <p className="tiny muted" style={{ margin: 0 }}>排程的是「現在的草稿」；排程後再修改，排程會在時間到時取消。最快 5 分鐘後、最晚 90 天內。</p>
              <form action={siteAction} className="mod-actions">
                <input type="hidden" name="workspace" value={m.tenant_slug} />
                <label className="small" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, color: 'var(--text)' }}>發布時間（台北時間）
                  <input type="datetime-local" name="at" required style={{ flex: '0 1 220px' }} /></label>
                <button className="btn btn-outline btn-sm" type="submit" name="op" value="schedule" disabled={!site.can_publish || (site.status === 'published' && !site.has_unpublished_changes)}>排程發布</button>
              </form>
            </>
          )}
        </section>
      )}

      {versions.length > 0 && (
        <section className="panel box" style={{ marginTop: 16, maxWidth: 720 }} aria-labelledby="ver-h">
          <h2 id="ver-h" style={{ marginTop: 0 }}>發布紀錄</h2>
          <ul className="cost-list">
            {versions.map((v) => (
              <li key={v.version}>
                <span>v{v.version}・{v.title}・{v.block_count} 個區塊{v.live && '（目前公開）'}</span>
                <span className="mod-actions">
                  <span className="tiny muted">{when(v.published_at)}</span>
                  {!v.live && (
                    <form action={siteAction}>
                      <input type="hidden" name="workspace" value={m.tenant_slug} /><input type="hidden" name="version" value={v.version} />
                      <button className="btn btn-outline btn-sm" type="submit" name="op" value="restore" aria-label={`把第 ${v.version} 版還原到草稿`}>還原到草稿</button>
                    </form>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="tiny muted" style={{ marginTop: 16 }}>推薦商品來自「推薦」中標為已審核或精選的項目；購買按鈕只使用你自己的聯盟連結。自訂網域之後開放。</p>
    </div>
  );
}
