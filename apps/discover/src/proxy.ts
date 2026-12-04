import { NextRequest, NextResponse } from 'next/server';
import { classifyAdminRequest, resolveAdminRoot } from './lib/admin-route-policy.ts';
export function proxy(req: NextRequest) {
  const development = process.env.NODE_ENV !== 'production';
  const root = resolveAdminRoot(process.env.ADMIN_ROUTER, development);
  const decision = classifyAdminRequest(req.nextUrl.pathname, root, development);
  if (decision.kind === 'deny') return new NextResponse('Not Found', {status:404,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}});
  if (decision.kind === 'rewrite') {
    const url = req.nextUrl.clone();
    url.pathname = decision.path;
    const res = NextResponse.rewrite(url);
    res.headers.set('Cache-Control','private, no-store');
    res.headers.set('X-Robots-Tag','noindex, nofollow');
    res.headers.set('Referrer-Policy','no-referrer');
    if (decision.path === '/admin/site/preview/frame') res.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'" + (development ? " 'unsafe-eval'" : '') + "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");
    return res;
  }
  return NextResponse.next();
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
