import { NextResponse, type NextRequest } from 'next/server';
import { withUser } from '@sr/db';
import { buildExport, EXPORT_AVAILABLE_DAYS } from '@sr/privacy';
import { getDb } from '@/lib/db.ts';
import { getSession } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Download of the subject's own data. Generated now, through RLS; never cached or stored. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s) return new NextResponse('Sign in required', { status: 401 });
  if (!UUID.test(id)) return new NextResponse('Not found', { status: 404 });
  const file = await withUser(await getDb(), s.user.id, async (q) => {
    const r = (await q.query<{ completed_at: string }>(
      `select completed_at from privacy_requests where id = $1 and subject_id = app_user_id() and kind in ('access','export') and status = 'completed'`, [id])).rows[0];
    if (!r || Date.now() - new Date(r.completed_at).getTime() > EXPORT_AVAILABLE_DAYS * 86_400_000) return null;
    return buildExport(q);
  });
  if (!file) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(JSON.stringify(file, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="snowrealm-my-data-${new Date().toISOString().slice(0, 10)}.json"`,
      'cache-control': 'no-store, private',
      'x-robots-tag': 'noindex',
    },
  });
}
