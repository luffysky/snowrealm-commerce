import { requireOpenMarket } from '@sr/catalog';
import { MarketId } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { planBudget } from '@sr/tools';
import { z } from 'zod';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

const Body = z.object({
  market: MarketId,
  currency: z.literal('TWD'),
  /** decimal string in major units, e.g. "60000" — never a float */
  budget: z.string().regex(/^\d{1,9}$/),
  items: z.array(z.object({ category: z.string().regex(/^[a-z0-9-]{1,64}$/), quantity: z.number().int().min(1).max(5) })).min(1).max(6),
});

/** T02: up to three plans priced by known total cost; over-budget and unknown fees are explicit. */
export const POST = handler(async (req) => {
  rateLimit(req, 'tools.budget', 60);
  const body = await parseBody(req, Body);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, body.market);
    return planBudget(q, { budget_minor: BigInt(body.budget) * 100n, currency: body.currency, market: body.market, items: body.items });
  });
});
