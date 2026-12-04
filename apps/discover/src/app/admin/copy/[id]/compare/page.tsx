
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { diffLines, getCopyDraft, getCopyVersion } from '@sr/copy';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { copyWorkspace, isWorkspace } from '../../workspace.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '比較版本・Copy Studio', robots: { index: false, follow: false } };

/** Side-by-side line diff of two versions of one draft (多版本文案比較). */
export default async function CompareVersions({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const ws = await copyWorkspace(sp.workspace, '比較版本');
  if (!isWorkspace(ws)) return ws;
  const a = Number(sp.a), b = Number(sp.b);
  if (!/^[0-9a-f-]{36}$/.test(id) || !Number.isInteger(a) || !Number.isInteger(b)) notFound();
  const data = await withTenant(await getDb(), { tenantId: ws.tenantId, userId: ws.userId }, async (q) => {
    try {
      const d = await getCopyDraft(q, id);
      return { d, va: await getCopyVersion(q, id, a), vb: await getCopyVersion(q, id, b) };
    } catch (e) { if (e instanceof ProblemError && e.code === 'not_found') return null; throw e; }
  });
  if (!data) notFound();
  const lines = diffLines(data.va.body, data.vb.body);
  const added = lines.filter((l) => l.op === 'add').length, removed = lines.filter((l) => l.op === 'del').length;
  return (
    <div className="wrap page-pad copy-page">
      <span className="tiny muted"><Link href={`${adminRoot()}/copy?workspace=${ws.slug}`}>Copy Studio</Link> / <Link href={`${adminRoot()}/copy/${id}?workspace=${ws.slug}`}>{data.d.title}</Link> / 比較</span>
      <h1 style={{ margin: 0 }}>比較 v{a} 與 v{b}</h1>
      <p className="small muted">新增 {added} 行、刪除 {removed} 行。綠色是 v{b} 新增的內容，紅色是 v{a} 有、v{b} 沒有的內容。</p>
      <ol className="copy-diff" aria-label={`v${a} 到 v${b} 的差異`}>
        {lines.map((l, i) => (
          <li key={i} className={`is-${l.op}`}>
            <span className="copy-diff-mark" aria-hidden="true">{l.op === 'add' ? '+' : l.op === 'del' ? '−' : ' '}</span>
            <span className="sr-only">{l.op === 'add' ? '新增：' : l.op === 'del' ? '刪除：' : ''}</span>
            <span>{l.text || ' '}</span>
          </li>
        ))}
      </ol>
      <p style={{ marginTop: 16 }}><Link className="btn btn-outline btn-sm" href={`${adminRoot()}/copy/${id}?workspace=${ws.slug}`}>回到編輯</Link></p>
    </div>
  );
}
