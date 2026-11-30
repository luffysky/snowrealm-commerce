import { compareOffers } from '@sr/product-radar';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';
import { jsonSafe } from '@/lib/product-radar.ts';

/** PR-UI-08: compare 2–6 of the workspace's own offers (?offers=a&offers=b). Never ordered by commission. */
export const GET = handler(async (req) => {
  const sp = req.nextUrl.searchParams;
  const ctx = await requireTenant('radar:read', sp.get('workspace') ?? undefined);
  return jsonSafe(await withTenant(await getDb(), ctx, (q) => compareOffers(q, sp.getAll('offers'))));
});
