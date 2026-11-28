import { getProduct, requireOpenMarket } from '@sr/catalog';
import { MarketId, ProblemError, Uuid } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

export const GET = handler(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!Uuid.safeParse(id).success) throw new ProblemError('not_found', 'product not found');
  const market = MarketId.catch('TW').parse(req.nextUrl.searchParams.get('market') ?? 'TW');
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, market);
    return getProduct(q, id, market);
  });
});
