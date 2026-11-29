import { getSearchJob } from '@sr/product-radar';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

/** Status and provider errors of one of the workspace's own search jobs. */
export const GET = handler<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ProblemError('not_found', 'job not found');
  const ctx = await requireTenant('radar:read', req.nextUrl.searchParams.get('workspace') ?? undefined);
  return withTenant(await getDb(), ctx, (q) => getSearchJob(q, id));
});
