import { requireOpenMarket } from '@sr/catalog';
import { MarketId } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { listDeals } from '@sr/tools';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** T07: currently valid promotions (expired / withdrawn never listed). */
export const GET = handler(async (req) => {
  const sp = req.nextUrl.searchParams;
  const market = MarketId.catch('TW').parse(sp.get('market') ?? 'TW');
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, market);
    const opts = { market, kind: sp.get('kind') ?? undefined, category: sp.get('category') ?? undefined, sort: sp.get('sort') ?? undefined };
    return { items: await listDeals(q, opts), upcoming: await listDeals(q, { market, upcoming: true, limit: 12 }) };
  });
});
