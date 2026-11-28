import { requireOpenMarket } from '@sr/catalog';
import { MarketId, Uuid } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { checkPc } from '@sr/tools';
import { z } from 'zod';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

const Body = z.object({
  market: MarketId,
  parts: z.object({
    cpu: Uuid.optional(), motherboard: Uuid.optional(), memory: Uuid.optional(), storage: Uuid.optional(),
    gpu: Uuid.optional(), cooler: Uuid.optional(), psu: Uuid.optional(), case: Uuid.optional(),
  }).strict(),
});

/** T03: compatibility issues (error / warn / unknown), known totals, rule_version. */
export const POST = handler(async (req) => {
  rateLimit(req, 'tools.pc', 60);
  const body = await parseBody(req, Body);
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, body.market);
    return checkPc(q, body);
  });
});
