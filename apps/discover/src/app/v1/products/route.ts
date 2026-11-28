import { listProducts, requireOpenMarket } from '@sr/catalog';
import { ProblemError, ProductListQuery, zodErrors } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

export const GET = handler(async (req) => {
  const r = ProductListQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!r.success) throw new ProblemError('bad_request', 'invalid query', zodErrors(r.error));
  return withPublic(await getDb(), async (q) => {
    await requireOpenMarket(q, r.data.market);
    return listProducts(q, r.data);
  });
});
