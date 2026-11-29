import { requireOpenMarket, reviewSummary } from '@sr/catalog';
import { MarketId, ProblemError, Uuid } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** SPEC §20: licensed review summary + sample. Fails closed (status explains why) when the market flag, licence or sample is missing. */
export const GET = handler(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!Uuid.safeParse(id).success) throw new ProblemError('not_found', 'product not found');
  const market = MarketId.catch('TW').parse(req.nextUrl.searchParams.get('market') ?? 'TW');
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, market);
    return reviewSummary(q, id, market);
  });
});
