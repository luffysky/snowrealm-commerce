import { NextResponse, type NextRequest } from 'next/server';
import { getCopyDraft } from '@sr/copy';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

/** Downloads the current version of one of the signed-in member's own copy drafts as Markdown (自有資料匯出). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new ProblemError('not_found', 'draft not found');
    const ctx = await requireTenant('copy:edit', req.nextUrl.searchParams.get('workspace') || undefined);
    const d = await withTenant(await getDb(), ctx, (q) => getCopyDraft(q, id));
    const file = `${d.title.replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').slice(0, 60)}-v${d.current_version}.md`;
    return new NextResponse(`<!-- ${d.title} v${d.current_version} — SnowRealm Copy Studio -->\n${d.body}\n`, {
      headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file)}`, 'cache-control': 'no-store' },
    });
  } catch (e) {
    const code = e instanceof ProblemError ? e.code : 'internal';
    const status = code === 'unauthenticated' ? 401 : code === 'forbidden' ? 403 : code === 'not_found' ? 404 : 500;
    if (status === 500) console.error(e);
    return NextResponse.json({ type: 'about:blank', title: status === 500 ? 'error' : code, status }, { status, headers: { 'content-type': 'application/problem+json' } });
  }
}
