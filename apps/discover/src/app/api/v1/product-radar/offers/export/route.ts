import { exportOffersCsv } from '@sr/product-radar';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

/** The workspace's own discovered offers as CSV (radar:read). Formula-like cells are prefixed with a quote; unknown is empty. */
export const GET = handler(async (req) => {
  const sp = req.nextUrl.searchParams;
  const ctx = await requireTenant('radar:read', sp.get('workspace') ?? undefined);
  const { csv } = await withTenant(await getDb(), ctx, (q) => exportOffersCsv(q, ctx, { keywords: sp.get('q') ?? undefined }));
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="product-radar-offers.csv"',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
});
