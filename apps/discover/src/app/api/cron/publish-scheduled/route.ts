import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { runScheduledPublishing } from '@sr/content';
import { getDb } from '@/lib/db.ts';

/**
 * Scheduled-publishing worker (SPEC §07 scheduled → published).
 * Triggered by Vercel Cron (vercel.json) with `Authorization: Bearer $CRON_SECRET`.
 * Without CRON_SECRET configured the endpoint refuses everything (fail closed).
 */
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const published = await runScheduledPublishing(await getDb());
  return NextResponse.json({ published, ran_at: new Date().toISOString() }, { headers: { 'cache-control': 'no-store' } });
}
