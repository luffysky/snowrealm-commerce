import Link from 'next/link';
import { ChevronRight, Cpu, Home } from 'lucide-react';
import { searchCatalog } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { PC_RULE_VERSION, PC_SLOTS } from '@sr/tools';
import { Landscape } from '@/components/art/Landscape.tsx';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';
import { PcBuilder, type SlotOptions } from './PcBuilder.tsx';

export const dynamic = 'force-dynamic';
export function generateMetadata() {
  return seoMetadata({ title: 'PC 配備搭配器・相容性檢查', description: '選擇處理器、主機板、記憶體、顯示卡、電源與機殼，自動檢查腳位、尺寸與功耗相容性，並估算含運費的總成本。', path: '/tools/pc-builder' }, null);
}

export default async function PcBuilderPage() {
  const options: SlotOptions = await withPublic(await getDb(), async (q) => {
    const out: SlotOptions = {};
    for (const s of PC_SLOTS) {
      const r = await searchCatalog(q, { market: DEFAULT_MARKET, category: s.category, perPage: 48, sort: 'price_asc' });
      out[s.slot] = r.items.map((p) => ({
        variant_id: p.variant_id, name: p.name, price_minor: p.best_price_minor, currency: p.currency,
        specs: p.specs.map((x) => `${String(x.value)}${x.unit ? ` ${x.unit}` : ''}`).join('・'),
      }));
    }
    return out;
  });

  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <p className="search-band-title"><Cpu size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />PC 配備搭配器</p>
          <p style={{ color: '#E4EAE6', fontSize: 14 }}>自訂你的電腦：檢查腳位、記憶體、尺寸與電源餘裕，並估算含已知運費的總成本。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/#tools">購物工具</Link><ChevronRight size={14} /> PC Builder</nav>
        <PcBuilder options={options} slots={PC_SLOTS.map((s) => ({ slot: s.slot, label: s.label, required: s.required }))} ruleVersion={PC_RULE_VERSION} />
      </div>
    </>
  );
}
