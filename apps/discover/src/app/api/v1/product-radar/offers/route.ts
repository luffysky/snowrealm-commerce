import { listOffers } from '@sr/product-radar';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

/** Cursor-paged discovered offers of the signed-in workspace. Unknown price / commission / stock come back as null, never 0. */
export const GET = handler(async (req) => {
  const sp = req.nextUrl.searchParams;
  const ctx = await requireTenant('radar:read', sp.get('workspace') ?? undefined);
  const min = sp.get('minCommissionRate');
  return withTenant(await getDb(), ctx, (q) => listOffers(q, {
    keywords: sp.get('q') ?? undefined, market: sp.get('market') ?? undefined, provider: sp.get('provider') ?? undefined,
    minCommissionRate: min === null || min === '' ? null : Number(min), includeUnknownCommission: sp.get('includeUnknownCommission') !== 'false',
    cursor: sp.get('cursor'), limit: Number(sp.get('limit') ?? 30) || 30,
  }));
});
