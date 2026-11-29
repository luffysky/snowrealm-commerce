import { notFound } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { siteCertificates } from '@sr/academy';
import { getPublicSite } from '@sr/sites';
import { SiteView } from '@/components/SiteView.tsx';
import { getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

async function load(slug: string) {
  try {
    return await withPublic(await getDb(), async (q) => ({ ...(await getPublicSite(q, slug)), certificates: await siteCertificates(q, slug) }));
  } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  const s = await load(slug);
  if (!s) return { title: '找不到這個品牌站', robots: { index: false, follow: false } };
  return seoMetadata({ title: `${s.snapshot.title}・創作者選物`, description: s.snapshot.seo_description || s.snapshot.tagline || `${s.snapshot.title} 的選物與文章`, path: `/c/${s.slug}` }, null);
}

export default async function CreatorSite({ params }: { params: Promise<{ slug: string }> }) {
  const s = await load((await params).slug);
  if (!s) notFound();
  return <SiteView s={s} certificates={s.certificates} />;
}
