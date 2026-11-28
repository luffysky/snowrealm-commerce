import Link from 'next/link';
import { ChevronRight, Home, Wallet } from 'lucide-react';
import { listCategories } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { Landscape } from '@/components/art/Landscape.tsx';
import { getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';
import { BudgetPlanner } from './BudgetPlanner.tsx';

export const dynamic = 'force-dynamic';
export function generateMetadata() {
  return seoMetadata({ title: '購物預算計算器', description: '輸入預算與想買的品項，產生省錢、平衡、進階三種組合；總額含已知運費與稅費，超出預算與未知費用都會清楚標示。', path: '/tools/budget' }, null);
}

export default async function BudgetPage() {
  const categories = await withPublic(await getDb(), (q) => listCategories(q));
  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <h1 className="search-band-title"><Wallet size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />購物預算計算器</h1>
          <p style={{ color: '#E4EAE6', fontSize: 14 }}>設定預算與品項，比較三種組合；未知運費不當成零。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/#tools">購物工具</Link><ChevronRight size={14} /> 預算計算</nav>
        <BudgetPlanner categories={categories.filter((c) => c.product_count > 0).map((c) => ({ slug: c.slug, name: c.name, icon: c.icon }))} />
      </div>
    </>
  );
}
