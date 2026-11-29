import Link from 'next/link';
import { ChevronRight, Home, Sparkles } from 'lucide-react';
import { ADVISOR_MAX_PICKS, ADVISOR_MAX_TEXT } from '@sr/tools';
import { Landscape } from '@/components/art/Landscape.tsx';
import { seoMetadata } from '@/lib/seo.ts';
import { AdvisorForm } from './AdvisorForm.tsx';

export function generateMetadata() {
  return seoMetadata({ title: 'AI 購物顧問・用一句話說出需求', description: '描述預算與用途，從資料庫挑出最多 5 個候選，每個都附理由與資料來源；不知道的規格與費用會直接標示。', path: '/tools/advisor' }, null);
}

export default function AdvisorPage() {
  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <h1 className="search-band-title"><Sparkles size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />AI 購物顧問</h1>
          <p className="band-sub">用一句話說出預算和用途，例如「3 萬以內、通勤用的輕薄筆電」。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/#tools">購物工具</Link><ChevronRight size={14} /> AI 購物顧問</nav>
        <AdvisorForm maxText={ADVISOR_MAX_TEXT} maxPicks={ADVISOR_MAX_PICKS} />
      </div>
    </>
  );
}
