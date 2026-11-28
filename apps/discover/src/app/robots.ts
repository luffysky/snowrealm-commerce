import type { MetadataRoute } from 'next';
import { SITE_INDEXABLE, SITE_URL } from '@/lib/seo.ts';

export default function robots(): MetadataRoute.Robots {
  if (!SITE_INDEXABLE) {
    // synthetic pre-launch catalog: keep every crawler out
    return { rules: { userAgent: '*', disallow: '/' } };
  }
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/dev/', '/go/', '/v1/', '/api/', '/wishlist', '/compare'] },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
