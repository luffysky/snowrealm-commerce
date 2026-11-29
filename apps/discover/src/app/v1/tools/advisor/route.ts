import { requireOpenMarket } from '@sr/catalog';
import { MarketId } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { advise, ADVISOR_MAX_TEXT } from '@sr/tools';
import { z } from 'zod';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** T04: rule-based shopping advisor. The request text is used for this answer only — never stored or logged. */
const Body = z.object({ market: MarketId, text: z.string().trim().min(2).max(ADVISOR_MAX_TEXT) }).strict();

export const POST = handler(async (req) => {
  rateLimit(req, 'tools.advisor', 30);
  const b = await parseBody(req, Body);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, b.market);
    return advise(q, { text: b.text, market: b.market });
  });
});
