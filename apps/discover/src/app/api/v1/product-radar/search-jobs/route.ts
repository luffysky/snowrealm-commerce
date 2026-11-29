import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSearchJob, listOffers } from '@sr/product-radar';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { assertSameOrigin, handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { radarAdapters } from '@/lib/product-radar.ts';
import { requireTenant } from '@/lib/session.ts';

const Body = z.object({
  market: z.enum(['TW', 'CN', 'GLOBAL']), keywords: z.string().min(1).max(100), providers: z.array(z.string().max(40)).min(1).max(12),
  currency: z.string().length(3).nullish(), minCommissionRate: z.number().min(0).max(1).nullish(), includeUnknownCommission: z.boolean().optional(),
  maxResults: z.number().int().min(1).max(50).optional(),
}).strict(); // a tenant_id in the body is rejected: the workspace always comes from the session

/** Product Radar search job (Addendum §8). 202 + job; Idempotency-Key required; same key with another body → 409. */
export const POST = handler(async (req, _ctx, requestId) => {
  assertSameOrigin(req);
  rateLimit(req, 'product-radar-search', 30);
  const ctx = await requireTenant('radar:search', req.nextUrl.searchParams.get('workspace') ?? undefined);
  const key = req.headers.get('idempotency-key');
  if (!key) throw new ProblemError('bad_request', 'Idempotency-Key header is required');
  const body = await parseBody(req, Body);
  const out = await withTenant(await getDb(), ctx, async (q) => {
    const job = await createSearchJob(q, ctx, body, key, radarAdapters());
    const page = await listOffers(q, { keywords: body.keywords, market: body.market, minCommissionRate: body.minCommissionRate ?? null,
      includeUnknownCommission: body.includeUnknownCommission, limit: body.maxResults ?? 30 });
    return { requestId, jobId: job.job_id, state: job.state, providerErrors: job.provider_errors, items: page.items, nextCursor: page.next_cursor };
  });
  return NextResponse.json(out, { status: 202 });
});
