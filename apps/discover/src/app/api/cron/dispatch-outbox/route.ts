import { NextResponse, type NextRequest } from 'next/server';
import { dispatchOutbox } from '@sr/core';
import { cronAuthorized } from '@/lib/cron.ts';
import { getDb } from '@/lib/db.ts';
import { OUTBOX_CONSUMERS } from '@/lib/outbox.ts';

/**
 * Outbox dispatcher worker (SPEC §21): at-least-once delivery with backoff, DLQ and inbox de-dup.
 * Triggered by Vercel Cron (vercel.json). Returns counts only — never event payloads.
 */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const result = await dispatchOutbox(await getDb(), OUTBOX_CONSUMERS);
  return NextResponse.json({ ...result, ran_at: new Date().toISOString() }, { headers: { 'cache-control': 'no-store' } });
}
