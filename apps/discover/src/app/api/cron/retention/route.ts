import { NextResponse, type NextRequest } from 'next/server';
import { purgeEmailAuth } from '@sr/db';
import { runRetention } from '@sr/core';
import { cronAuthorized } from '@/lib/cron.ts';
import { getDb } from '@/lib/db.ts';

/** Daily retention job (SPEC §19). Vercel Cron with Authorization: Bearer $CRON_SECRET; fails closed without it. Counts only. */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = await getDb();
  const run = await runRetention(db, { trigger: 'cron' });
  await purgeEmailAuth(db);
  return NextResponse.json(run, { headers: { 'cache-control': 'no-store' } });
}
