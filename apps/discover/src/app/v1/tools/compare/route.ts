import { requireOpenMarket } from '@sr/catalog';
import { CompareRequest } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { compare } from '@sr/tools';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

export const POST = handler(async (req) => {
  rateLimit(req, 'tools.compare', 30);
  const body = await parseBody(req, CompareRequest);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, body.market);
    return compare(q, body);
  });
});
