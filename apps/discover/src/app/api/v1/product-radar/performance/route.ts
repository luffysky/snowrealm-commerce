import { performanceReport } from '@sr/product-radar';
import { withTenant } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { jsonSafe, reportPeriod } from '@/lib/product-radar.ts';
import { requireTenant } from '@/lib/session.ts';

/** PR-009 performance for a period (radar:read). Unknown commission is counted, never 0; small groups are hidden. */
export const GET = handler(async (req) => {
  const sp = req.nextUrl.searchParams;
  const ctx = await requireTenant('radar:read', sp.get('workspace') ?? undefined);
  const { from, to } = reportPeriod(sp.get('from'), sp.get('to'));
  return jsonSafe(await withTenant(await getDb(), ctx, (q) => performanceReport(q, { from, to, currency: sp.get('currency') ?? 'TWD' })));
});
