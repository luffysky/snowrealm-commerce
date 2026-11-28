import Link from 'next/link';
import { ChevronRight, Gift, Home } from 'lucide-react';
import { INTERESTS, OCCASIONS } from '@sr/tools';
import { Landscape } from '@/components/art/Landscape.tsx';
import { seoMetadata } from '@/lib/seo.ts';
import { GiftFinder } from './GiftFinder.tsx';

export function generateMetadata() {
  return seoMetadata({ title: '送禮推薦・依場合與預算找禮物', description: '選擇場合、對方興趣與預算，取得附推薦理由的禮物清單；不需要提供姓名或生日。', path: '/tools/gifts' }, null);
}

export default async function GiftsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const occ = (await searchParams).occasion;
  const initial = occ && occ in OCCASIONS ? occ : 'birthday';
  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <h1 className="search-band-title"><Gift size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />送禮推薦</h1>
          <p className="band-sub">選場合、興趣與預算就好，不需要姓名或生日。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/#tools">購物工具</Link><ChevronRight size={14} /> 送禮推薦</nav>
        <GiftFinder
          initialOccasion={initial}
          occasions={Object.entries(OCCASIONS).map(([k, v]) => ({ key: k, label: v.label }))}
          interests={Object.entries(INTERESTS).map(([k, v]) => ({ key: k, label: v.label }))}
        />
      </div>
    </>
  );
}
