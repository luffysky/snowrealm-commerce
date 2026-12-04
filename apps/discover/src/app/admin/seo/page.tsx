
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withTenant } from '@sr/db';
import { checkSeo, listEntries, listSeoResources, score } from '@sr/seo';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { SITE_INDEXABLE } from '@/lib/seo.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'SEO・GEO・AEO' };

export default async function SeoAdmin({ searchParams }: { searchParams: Promise<{ group?: string; status?: string }> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>SEO・GEO・AEO</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;

  const { resources, entries } = await withTenant(await getDb(), { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    resources: await listSeoResources(q), entries: await listEntries(q),
  }));
  const byKey = new Map(entries.map((e) => [`${e.resource_type}:${e.resource_key}`, e]));
  const rows = resources.map((r) => {
    const e = byKey.get(`${r.type}:${r.key}`);
    const status = !e ? 'none' : !e.published_version ? 'draft' : e.has_unpublished_changes ? 'changed' : 'published';
    return { r, e, status, s: e ? score(checkSeo(e)) : 0 };
  });
  const groups = [...new Set(resources.map((r) => r.group.split('・')[0]!))];
  const shown = rows.filter((x) => (!sp.group || x.r.group.startsWith(sp.group)) && (!sp.status || x.status === sp.status));
  const count = (st: string) => rows.filter((x) => x.status === st).length;
  const LABEL: Record<string, string> = { none: '未設定', draft: '草稿', changed: '有未發布修改', published: '已發布' };
  const q = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ group: sp.group, status: sp.status, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `${adminRoot()}/seo${p.size ? `?${p}` : ''}`;
  };

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / SEO・GEO・AEO</span>
      <h1 style={{ margin: '2px 0 6px' }}>SEO・GEO・AEO</h1>
      <p className="small muted">為每個公開頁面編輯搜尋標題與描述（SEO）、可被 AI 引用的重點摘要與事實（GEO）、常見問答（AEO）。可用 AI 產生草稿，但一律由人工儲存與發布。</p>
      {!SITE_INDEXABLE && <p className="notice" style={{ marginTop: 10 }}>目前全站設定為不收錄（SITE_INDEXABLE 未開啟，因為商品仍是合成資料）。可以先編輯與發布，正式上線開啟後才會被搜尋引擎收錄。</p>}

      <div className="stats" style={{ marginTop: 16 }}>
        {(['none', 'draft', 'changed', 'published'] as const).map((st) => (
          <Link key={st} href={q({ status: sp.status === st ? undefined : st })} className="stat" aria-current={sp.status === st}>
            <div className="v">{count(st)}</div><div className="k">{LABEL[st]}</div>
          </Link>
        ))}
        <div className="stat"><div className="v small" style={{ fontSize: 14 }}><a href="/sitemap.xml" target="_blank"><u>sitemap.xml</u></a>・<a href="/robots.txt" target="_blank"><u>robots.txt</u></a>・<a href="/llms.txt" target="_blank"><u>llms.txt</u></a></div><div className="k">自動產生</div></div>
      </div>

      <nav className="tabs" aria-label="頁面類型" style={{ marginTop: 16 }}>
        <Link href={q({ group: undefined })} aria-current={!sp.group}>全部 <small>({rows.length})</small></Link>
        {groups.map((g) => <Link key={g} href={q({ group: g })} aria-current={sp.group === g}>{g} <small>({rows.filter((x) => x.r.group.startsWith(g)).length})</small></Link>)}
      </nav>

      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>頁面</th><th>類型</th><th>狀態</th><th className="num">完整度</th><th>更新</th><th /></tr></thead>
          <tbody>
            {shown.map(({ r, e, status, s }) => (
              <tr key={`${r.type}:${r.key}`}>
                <td><b>{r.label}</b><br /><span className="tiny muted mono">{r.path}</span></td>
                <td className="small">{r.group}</td>
                <td><span className={`badge ${status === 'published' ? 'ok' : status === 'none' ? '' : 'warn'}`}>{LABEL[status]}</span>{e?.ai_assisted && <span className="badge" style={{ marginLeft: 4 }}>AI 輔助</span>}</td>
                <td className="num">{e ? <span className={`score sm ${s >= 80 ? 'good' : s >= 50 ? 'mid' : 'low'}`}>{s}</span> : '—'}</td>
                <td className="small">{e ? when(e.updated_at) : '—'}</td>
                <td><Link className="btn btn-outline btn-sm" href={`${adminRoot()}/seo/edit?type=${r.type}&key=${encodeURIComponent(r.key)}`}>編輯</Link></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={6} className="muted">沒有符合的頁面。</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
