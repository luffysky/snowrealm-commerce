import { importReport } from '@sr/affiliate';
import { AffiliateImportRequest } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { NextResponse } from 'next/server';
import { assertSameOrigin, handler, parseBody } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

export const POST = handler(async (req) => {
  assertSameOrigin(req);
  const ctx = await requireTenant('affiliate:import', req.nextUrl.searchParams.get('workspace') ?? undefined);
  const body = await parseBody(req, AffiliateImportRequest);
  const result = await withTenant(await getDb(), ctx, (q) => importReport(q, ctx.tenantId, body));
  return NextResponse.json(result, { status: result.duplicate_file ? 200 : 201 });
});
