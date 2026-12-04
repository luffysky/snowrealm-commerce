import { adminPath } from '@/lib/admin-router.ts';
import { DEV_SUBJECTS } from '@sr/db';
import { NextResponse, type NextRequest } from 'next/server';
import { DEV_COOKIE, devAuthEnabled } from '@/lib/session.ts';

/** DEV ONLY synthetic sign-in. 404 unless DEV_AUTH=1 and not production. */
export async function GET(req: NextRequest) {
  if (!devAuthEnabled()) return new NextResponse('Not found', { status: 404 });
  const as = req.nextUrl.searchParams.get('as') ?? '';
  const subject = (DEV_SUBJECTS as Record<string, string>)[as];
  if (!subject) return new NextResponse('unknown dev user', { status: 400 });
  // only same-site relative paths (no protocol-relative //host) to avoid an open redirect
  const next = req.nextUrl.searchParams.get('next') ?? '';
  const target = /^\/(?![/\\])[\w\-/?=&%.]*$/.test(next) ? next : as === 'buyer' ? '/me' : '/admin';
  const res = NextResponse.redirect(new URL(adminPath(target), req.url), 303);
  res.cookies.set(DEV_COOKIE, subject, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 8 * 3600 });
  return res;
}
