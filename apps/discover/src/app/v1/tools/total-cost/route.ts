import { requireOpenMarket } from '@sr/catalog';
import { TotalCostRequest } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { totalCost } from '@sr/tools';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

export const POST = handler(async (req) => {
  rateLimit(req, 'tools.total-cost', 30);
  const body = await parseBody(req, TotalCostRequest);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, body.market);
    return totalCost(q, body);
  });
});
