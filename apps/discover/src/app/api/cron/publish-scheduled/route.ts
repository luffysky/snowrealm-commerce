import { NextResponse, type NextRequest } from 'next/server';
import { runScheduledPublishing } from '@sr/content';
import { cronAuthorized } from '@/lib/cron.ts';
import { getDb } from '@/lib/db.ts';

/**
 * Scheduled-publishing worker (SPEC §07 scheduled → published).
 * Triggered by Vercel Cron (vercel.json) with `Authorization: Bearer $CRON_SECRET`.
 * Without CRON_SECRET configured the endpoint refuses everything (fail closed).
 */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const published = await runScheduledPublishing(await getDb());
  return NextResponse.json({ published, ran_at: new Date().toISOString() }, { headers: { 'cache-control': 'no-store' } });
}
