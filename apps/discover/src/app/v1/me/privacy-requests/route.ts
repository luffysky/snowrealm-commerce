import { z } from 'zod';
import { ProblemError } from '@sr/contracts';
import { withUser } from '@sr/db';
import { createRequest, fulfillSelfService, listMyRequests } from '@sr/privacy';
import { assertSameOrigin, handler, parseBody } from '@/lib/api.ts';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { getSession } from '@/lib/session.ts';
import { clearStepUp, readStepUp } from '@/lib/stepup.ts';

async function subject() {
  const s = await getSession();
  if (!s) throw new ProblemError('unauthenticated', 'sign in required');
  return s.user.id;
}

/** SPEC §19: the signed-in subject's own privacy requests. */
export const GET = handler(async () => {
  const uid = await subject();
  return { items: await withUser(await getDb(), uid, (q) => listMyRequests(q)) };
});

const Body = z.object({ type: z.enum(['access', 'export', 'correct', 'delete']), details: z.string().max(1000).optional() }).strict();

/** POST /me/privacy-requests: type → request_id; self + step-up (deletion). */
export const POST = handler(async (req) => {
  assertSameOrigin(req);
  const uid = await subject();
  const body = await parseBody(req, Body);
  const stepUpAt = body.type === 'delete' ? await readStepUp(uid) : null;
  const db = await getDb();
  const r = await withUser(db, uid, (q) => createRequest(q, uid, { kind: body.type, market: DEFAULT_MARKET, details: body.details, stepUpAt }));
  if (body.type === 'access' || body.type === 'export') await fulfillSelfService(db, r.id);
  if (body.type === 'delete') await clearStepUp();
  return Response.json({ request_id: r.id, status: body.type === 'access' || body.type === 'export' ? 'completed' : r.status, due_at: r.due_at },
    { status: 201, headers: { 'cache-control': 'no-store' } });
});
