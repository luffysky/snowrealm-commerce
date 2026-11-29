import { NextResponse, type NextRequest } from 'next/server';
import { runRetention } from '@sr/core';
import { cronAuthorized } from '@/lib/cron.ts';
import { getDb } from '@/lib/db.ts';

/** Daily retention job (SPEC §19). Vercel Cron with Authorization: Bearer $CRON_SECRET; fails closed without it. Counts only. */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const run = await runRetention(await getDb(), { trigger: 'cron' });
  return NextResponse.json(run, { headers: { 'cache-control': 'no-store' } });
}
