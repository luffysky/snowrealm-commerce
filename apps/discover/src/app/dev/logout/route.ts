import { NextResponse, type NextRequest } from 'next/server';
import { adminPath } from '@/lib/admin-router.ts';
import { DEV_COOKIE, devAuthEnabled } from '@/lib/session.ts';

export async function GET(req: NextRequest) {
  if (!devAuthEnabled()) return new NextResponse('Not found', { status: 404 });
  const res = NextResponse.redirect(new URL(adminPath('/admin'), req.url), 303);
  res.cookies.delete(DEV_COOKIE);
  return res;
}
