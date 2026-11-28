import { recordClick } from '@sr/affiliate';
import { requireOpenMarket } from '@sr/catalog';
import { ClickEventRequest, ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { NextResponse } from 'next/server';
import { handler, parseBody, rateLimit } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** Records a click without redirecting. No PII; no session pseudonym without consent. */
export const POST = handler(async (req) => {
  rateLimit(req, 'events.click', 120);
  const body = await parseBody(req, ClickEventRequest);
  const dest = await withPublic(await getDb(), async (q) => {
    const m = await requireOpenMarket(q, body.market);
    if (!m.flags.affiliate_links) throw new ProblemError('rule_violation', 'affiliate links are disabled in this market');
    return recordClick(q, { link_id: body.link_id, placement: body.placement, market: body.market, session_pseudonym: null });
  });
  if (!dest) throw new ProblemError('not_found', 'link not found');
  return NextResponse.json({ accepted: true }, { status: 202 });
});
