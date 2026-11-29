import { NextResponse, type NextRequest } from 'next/server';
import { runScheduledPublishing } from '@sr/content';
import { runScheduledSitePublishing } from '@sr/sites';
import { cronAuthorized } from '@/lib/cron.ts';
import { getDb } from '@/lib/db.ts';

/**
 * Scheduled-publishing worker (SPEC §07 scheduled → published).
 * Triggered by Vercel Cron (vercel.json) with `Authorization: Bearer $CRON_SECRET`.
 * Without CRON_SECRET configured the endpoint refuses everything (fail closed).
 */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = await getDb();
  const published = await runScheduledPublishing(db);
  const sites = await runScheduledSitePublishing(db);
  return NextResponse.json({ published, sites, ran_at: new Date().toISOString() }, { headers: { 'cache-control': 'no-store' } });
}
