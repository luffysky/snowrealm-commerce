import { SiteView } from '@/components/SiteView.tsx';
import { loadPreview } from '../load.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '品牌站預覽（手機）', robots: { index: false, follow: false } };

/** Draft preview rendered inside the phone-width frame (CSP allows framing by this site only, for this path only). */
export default async function SitePreviewFrame({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const r = await loadPreview(await searchParams);
  if (!('s' in r)) return r;
  return <SiteView s={r.s} preview />;
}
