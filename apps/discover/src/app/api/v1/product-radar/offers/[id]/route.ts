import { getOfferDetail } from '@sr/product-radar';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';
import { jsonSafe } from '@/lib/product-radar.ts';

/** PR-UI-03: one of the workspace's own offers with total cost, uncertainties and the same model on other providers. */
export const GET = handler<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ProblemError('not_found', 'offer not found');
  const ctx = await requireTenant('radar:read', req.nextUrl.searchParams.get('workspace') ?? undefined);
  return jsonSafe(await withTenant(await getDb(), ctx, (q) => getOfferDetail(q, id)));
});
