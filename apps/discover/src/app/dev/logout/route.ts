import { NextResponse, type NextRequest } from 'next/server';
import { DEV_COOKIE } from '@/lib/session.ts';

export async function GET(req: NextRequest) {
  const res = NextResponse.redirect(new URL('/admin', req.url), 303);
  res.cookies.delete(DEV_COOKIE);
  return res;
}
