import { requireOpenMarket } from '@sr/catalog';
import { MarketId } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { INTERESTS, OCCASIONS, suggestGifts, type Interest, type Occasion } from '@sr/tools';
import { z } from 'zod';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** T05: anonymous gift ideas. No names, birthdays or other personal data are accepted. */
const Body = z.object({
  market: MarketId,
  occasion: z.enum(Object.keys(OCCASIONS) as [Occasion, ...Occasion[]]),
  interests: z.array(z.enum(Object.keys(INTERESTS) as [Interest, ...Interest[]])).max(5).default([]),
  budget_min: z.string().regex(/^\d{1,9}$/).default('0'),
  budget_max: z.string().regex(/^\d{1,9}$/),
}).strict();

export const POST = handler(async (req) => {
  rateLimit(req, 'tools.gifts', 60);
  const b = await parseBody(req, Body);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, b.market);
    return suggestGifts(q, { occasion: b.occasion, interests: b.interests, market: b.market,
      budget_min_minor: BigInt(b.budget_min) * 100n, budget_max_minor: BigInt(b.budget_max) * 100n });
  });
});
