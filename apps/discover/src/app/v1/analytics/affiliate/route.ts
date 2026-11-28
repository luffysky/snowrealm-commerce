import { affiliateSummary } from '@sr/analytics';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

export const GET = handler(async (req) => {
  const ctx = await requireTenant('analytics:read', req.nextUrl.searchParams.get('workspace') ?? undefined);
  return withTenant(await getDb(), ctx, (q) => affiliateSummary(q));
});
