import { requireOpenMarket } from '@sr/catalog';
import { MarketId } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { upcomingEvents } from '@sr/market-radar';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** Market Radar: upcoming shopping festivals for a market. `date_status` says whether a date is confirmed. */
export const GET = handler(async (req) => {
  const sp = req.nextUrl.searchParams;
  const market = MarketId.catch('TW').parse(sp.get('market') ?? 'TW');
  const limit = Math.min(Math.max(Number(sp.get('limit') ?? 20) || 20, 1), 100);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, market);
    return { market, items: await upcomingEvents(q, market, { limit }) };
  });
});
