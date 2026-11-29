import { NextResponse, type NextRequest } from 'next/server';
import { runSocialPublishing } from '@sr/social';
import { cronAuthorized } from '@/lib/cron.ts';
import { getDb } from '@/lib/db.ts';
import { dispatchNow } from '@/lib/outbox.ts';
import { socialAdapters } from '@/lib/social.ts';

/** Studio publishing worker (SPEC §09). Vercel Cron with Authorization: Bearer $CRON_SECRET; fails closed without it. Counts only. */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = await getDb();
  const r = await runSocialPublishing(db, socialAdapters(db));
  await dispatchNow(db);
  return NextResponse.json({ ...r, ran_at: new Date().toISOString() }, { headers: { 'cache-control': 'no-store' } });
}
