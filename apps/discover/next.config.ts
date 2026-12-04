import type { NextConfig } from 'next';
import { resolveAdminRoot } from './src/lib/admin-route-policy.ts';

const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
/** Only the creator's draft-preview frame may be embedded, and only by this site (phone-width preview). */
const cspPreviewFrame = csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'");

const config: NextConfig = {
  transpilePackages: ['@sr/academy', '@sr/affiliate', '@sr/analytics', '@sr/catalog', '@sr/content', '@sr/contracts', '@sr/core', '@sr/db', '@sr/market-radar', '@sr/privacy', '@sr/seo', '@sr/sites', '@sr/social', '@sr/copy', '@sr/product-radar', '@sr/tools', '@sr/vault'],
  serverExternalPackages: ['@electric-sql/pglite'],
  poweredByHeader: false,
  async headers() {
    const root = resolveAdminRoot(process.env.ADMIN_ROUTER, process.env.NODE_ENV !== 'production');
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }, {
      // later rules win for the same header key
      source: '/admin/site/preview/frame',
      headers: [{ key: 'Content-Security-Policy', value: cspPreviewFrame }],
    }, ...(root && root !== '/admin' ? [{ source: root + '/site/preview/frame', headers: [{ key: 'Content-Security-Policy', value: cspPreviewFrame }] }] : [])];
  },
};

export default config;
