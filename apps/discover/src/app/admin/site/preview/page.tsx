
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { SiteView } from '@/components/SiteView.tsx';
import { loadPreview } from './load.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '品牌站預覽', robots: { index: false, follow: false } };

/** Draft preview: the creator's own unpublished version, read through tenant RLS. Never cached, never indexed. */
export default async function SitePreview({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const r = await loadPreview(sp);
  if (!('s' in r)) return r;
  const view = sp.view === 'mobile' ? 'mobile' : 'desktop';
  const base = `${adminRoot()}/site/preview?workspace=${r.workspace}`;
  return (
    <>
      <div className="wrap row spread" style={{ paddingTop: 'var(--sp-3)', flexWrap: 'wrap', gap: 8 }}>
        <Link className="small" href={`${adminRoot()}/site?workspace=${r.workspace}`}>← 回到品牌站設定</Link>
        <nav className="row small" aria-label="預覽尺寸">
          <Link className="chip" aria-current={view === 'desktop' ? 'page' : undefined} href={`${base}&view=desktop`}>桌面</Link>
          <Link className="chip" aria-current={view === 'mobile' ? 'page' : undefined} href={`${base}&view=mobile`}>手機（390px）</Link>
        </nav>
      </div>
      {view === 'mobile' ? (
        <div className="wrap preview-phone-wrap">
          <iframe className="preview-phone" src={`${adminRoot()}/site/preview/frame?workspace=${r.workspace}`} title="手機版預覽（390px 寬）" />
        </div>
      ) : <SiteView s={r.s} preview />}
    </>
  );
}
