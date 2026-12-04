
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withTenant, withUser } from '@sr/db';
import { CSV_HEADERS, listImports, listProviders } from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { radarRollback } from '../actions.ts';
import { ImportForm } from './ImportForm.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '手動 CSV 匯入・Product Radar', robots: { index: false, follow: false } };

/** PR-UI-07: paste or upload a CSV exported from your own platform account → preview → import → rollback. */
export default async function RadarImport({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>手動 CSV 匯入</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:write')) return <div className="wrap page-pad"><h1>手動 CSV 匯入</h1><p className="notice">你的角色沒有「匯入與管理商品探索資料」權限。</p></div>;
  const { providers, imports } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({ providers: await listProviders(q), imports: await listImports(q) }));
  const csvProviders = providers.filter((p) => p.kind !== 'mock' && p.capabilities.manual_csv === 'enabled').map((p) => ({ code: p.code, name: p.name }));
  const ws = m.tenant_slug;
  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${ws}`}>Product Radar</Link> / CSV 匯入</span>
      <h1 style={{ margin: 0 }}>手動 CSV 匯入</h1>
      <p className="small muted" style={{ marginTop: 6 }}>貼上或上傳你從自己的平台帳號匯出、整理的商品資料。先預覽、確認後才寫入；同一份檔案不會重複匯入；隨時可以回滾。資料只在你的工作空間。</p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
      <p className="tiny muted">欄位（依序）：<code className="code-wrap">{CSV_HEADERS.join(',')}</code>。沒有的值留空（不要填 0）；有價格時要填幣別與觀測時間；佣金可寫 0.05 或 5%；網址只接受 https；以 = + - @ 開頭的儲存格會被拒絕（防試算表公式注入）。</p>
      <ImportForm workspace={ws} providers={csvProviders} />
      <section aria-labelledby="imp-h" style={{ marginTop: 'var(--sp-5)' }}>
        <h2 id="imp-h">匯入紀錄</h2>
        {imports.length === 0 ? <div className="empty">還沒有匯入。</div> : (
          <ul className="cost-list">{imports.map((i) => (
            <li key={i.id}>
              <span>{providers.find((p) => p.code === i.provider_code)?.name ?? i.provider_code}・匯入 {i.imported_count}・重複 {i.duplicate_count}・拒絕 {i.rejected_count}・{i.state === 'rolled_back' ? '已回滾' : '有效'}<br />
                <span className="tiny muted">{when(i.created_at)}</span></span>
              {i.state !== 'rolled_back' && (
                <form action={radarRollback}><input type="hidden" name="workspace" value={ws} /><input type="hidden" name="id" value={i.id} />
                  <button className="btn btn-outline btn-sm" type="submit" aria-label={`回滾 ${when(i.created_at)} 的匯入`}>回滾</button></form>
              )}
            </li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
