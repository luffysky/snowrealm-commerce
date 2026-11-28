import 'server-only';
import type { Metadata } from 'next';
import { withPublic } from '@sr/db';
import { getPublishedSeo, type ResourceType, type SeoFields } from '@sr/seo';
import { getDb, OFFICIAL_TENANT_SLUG } from './db.ts';

/** Indexing stays off until the catalog is real (synthetic data must not be indexed). */
export const SITE_INDEXABLE = process.env.SITE_INDEXABLE === '1';
export const SITE_URL = (process.env.SITE_URL ?? 'http://localhost:3100').replace(/\/$/, '');

export async function publishedSeo(type: ResourceType, key: string): Promise<SeoFields | null> {
  return withPublic(await getDb(), (q) => getPublishedSeo(q, OFFICIAL_TENANT_SLUG, type, key));
}

/** Page defaults, overridden by the published SEO entry when present. */
export function seoMetadata(defaults: { title: string; description: string; path: string }, seo: SeoFields | null): Metadata {
  const title = seo?.meta_title || defaults.title;
  const description = seo?.meta_description || defaults.description;
  const canonical = seo?.canonical_path || defaults.path;
  const index = SITE_INDEXABLE && !seo?.noindex;
  return {
    title: { absolute: title.includes('SnowRealm') ? title : `${title}｜SnowRealm Commerce` },
    description,
    alternates: { canonical, languages: { 'zh-TW': canonical, 'x-default': canonical } },
    robots: { index, follow: index },
    openGraph: { title, description, url: canonical, siteName: 'SnowRealm Commerce', locale: 'zh_TW', type: 'website' },
  };
}

/** JSON for <script type="application/ld+json">, safe against `</script>` injection. */
export function ldJson(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
