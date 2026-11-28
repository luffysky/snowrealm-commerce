import { recordClick } from '@sr/affiliate';
import { MarketId, Uuid } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { NextResponse, type NextRequest } from 'next/server';
import { rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/**
 * Outbound affiliate redirect. Only destinations stored on an active, validated link are reachable,
 * so this is not an open redirect. The original link owner keeps attribution.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ linkId: string }> }) {
  const { linkId } = await ctx.params;
  const p = req.nextUrl.searchParams.get('p') ?? '';
  const placement = /^[a-z0-9_-]{1,32}$/.test(p) ? p : 'unknown';
  const market = MarketId.catch('TW').parse(req.nextUrl.searchParams.get('m') ?? 'TW');
  const notFound = () => new NextResponse('連結不存在或已停用', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (!Uuid.safeParse(linkId).success) return notFound();
  try { rateLimit(req, 'go', 120); } catch { return new NextResponse('Too many requests', { status: 429 }); }
  const dest = await withPublic(await getDb(), async (q) => {
    const m = (await q.query<{ status: string; flags: Record<string, boolean> }>('select status, flags from markets where id = $1', [market])).rows[0];
    if (!m || m.status !== 'active' || !m.flags.affiliate_links) return null;
    return recordClick(q, { link_id: linkId, placement, market, session_pseudonym: null });
  });
  if (!dest) return notFound();
  return NextResponse.redirect(dest, { status: 302, headers: { 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
