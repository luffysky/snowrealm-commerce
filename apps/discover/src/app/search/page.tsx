import Link from 'next/link';
import { Suspense } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Cpu, Gift, GitCompareArrows, Home, SlidersHorizontal, Sparkles, Wallet, Wrench } from 'lucide-react';
import { searchCatalog, SORTS, type SortKey } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { upcomingEvents } from '@sr/market-radar';
import { SearchBand } from '@/components/Chrome.tsx';
import { ProductCard } from '@/components/ProductCard.tsx';
import { SortSelect } from '@/components/client/SortSelect.tsx';
import { TAGS } from '@/components/ui.tsx';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { publishedSeo, seoMetadata } from '@/lib/seo.ts';
import { AnswerBlock, FaqBlock } from '@/components/SeoBlocks.tsx';

export const dynamic = 'force-dynamic';
export async function generateMetadata({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const category = one(sp.category);
  const q = one(sp.q);
  const filtered = !!(q || one(sp.brand) || one(sp.tag) || one(sp.min) || one(sp.max) || one(sp.page) || one(sp.sort));
  if (category && /^[a-z0-9-]{1,64}$/.test(category)) {
    const md = seoMetadata({ title: `${CATEGORY_TITLES[category] ?? '商品'}推薦與比價`, description: '比較規格與跨平台價格，含運費與稅費的總成本試算。', path: `/search?category=${category}` },
      await publishedSeo('category', category));
    // filtered/sorted/paged variants point to the clean category page and are not indexed separately
    return filtered ? { ...md, robots: { index: false, follow: true } } : md;
  }
  return { title: q ? `「${q.slice(0, 40)}」搜尋結果` : '搜尋商品', robots: { index: false, follow: true }, alternates: { canonical: '/search' } };
}

const CATEGORY_TITLES: Record<string, string> = {
  laptops: '筆記型電腦', gpus: '顯示卡', home: '居家生活', audio: '音訊・耳機', cameras: '相機・影像', gaming: '遊戲・電競',
  kitchen: '廚房・家電', outdoor: '戶外・旅遊', fitness: '運動・健身', beauty: '美妝・保養', fashion: '服飾・配件', pets: '寵物用品',
};

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const intOrUndef = (v: string | undefined) => (v && /^\d{1,9}$/.test(v) ? Number(v) : undefined);

function href(base: SP, patch: Record<string, string | string[] | undefined>) {
  const p = new URLSearchParams();
  const merged = { ...base, ...patch };
  for (const [k, v] of Object.entries(merged)) {
    for (const x of many(v)) if (x) p.append(k, x);
  }
  const s = p.toString();
  return s ? `/search?${s}` : '/search';
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const q = one(sp.q)?.slice(0, 100);
  const category = one(sp.category)?.slice(0, 64);
  const brands = many(sp.brand).slice(0, 20);
  const tag = one(sp.tag)?.slice(0, 32);
  const min = intOrUndef(one(sp.min));
  const max = intOrUndef(one(sp.max));
  const sort = (one(sp.sort) ?? 'recommended') as SortKey;
  const page = intOrUndef(one(sp.page)) ?? 1;

  const pure = !!category && !q && !brands.length && !tag && min === undefined && max === undefined && page === 1;
  const seo = pure ? await publishedSeo('category', category!) : null;
  const [r, festivals] = await withPublic(await getDb(), async (tx) => [await searchCatalog(tx, {
    market: DEFAULT_MARKET, q, category, brands, tag, sort, page, perPage: 12,
    minMinor: min !== undefined ? BigInt(min) * 100n : undefined,
    maxMinor: max !== undefined ? BigInt(max) * 100n : undefined,
  }), await upcomingEvents(tx, DEFAULT_MARKET, { limit: 3 })] as const);
  const catName = r.facets.categories.find((c) => c.slug === category)?.name;
  const heading = q ? `「${q}」的搜尋結果` : catName ? catName : tag && TAGS[tag] ? TAGS[tag].label : '全部商品';
  const allCount = r.facets.categories.reduce((n, c) => n + c.count, 0);
  const base: SP = { q, category, brand: brands, tag, min: one(sp.min), max: one(sp.max), sort: sort === 'recommended' ? undefined : sort };

  const activeCount = (category ? 1 : 0) + brands.length + (tag ? 1 : 0) + (min !== undefined || max !== undefined ? 1 : 0);
  return (
    <>
      <SearchBand q={q} title="搜尋全球好物・用更聰明的方式購物" />
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /> 搜尋結果{catName ? <> <ChevronRight size={14} /> {catName}</> : null}</nav>
        <div className="search-layout">
          {/* ── filters ── */}
          <aside className="panel filters" aria-label="篩選條件">
            <div className="filter-head"><h2><SlidersHorizontal size={18} aria-hidden="true" />篩選條件</h2><Link href={q ? `/search?q=${encodeURIComponent(q)}` : '/search'}>清除全部</Link></div>
            {(category || brands.length > 0 || tag || min !== undefined || max !== undefined) && (
              <div className="active-filters">
                {catName && <Link href={href(base, { category: undefined })}>{catName} ✕</Link>}
                {brands.map((b) => <Link key={b} href={href(base, { brand: brands.filter((x) => x !== b) })}>{r.facets.brands.find((x) => x.slug === b)?.name ?? b} ✕</Link>)}
                {tag && <Link href={href(base, { tag: undefined })}>{TAGS[tag]?.label ?? tag} ✕</Link>}
                {(min !== undefined || max !== undefined) && <Link href={href(base, { min: undefined, max: undefined })}>NT$ {min ?? 0}–{max ?? '∞'} ✕</Link>}
              </div>
            )}
            {/* narrow screens: collapsed by default (CSS checkbox toggle, works without JavaScript); always open on desktop */}
            <input type="checkbox" id="filters-toggle" className="filters-toggle" aria-controls="filters-form" />
            <label htmlFor="filters-toggle" className="filters-toggle-btn btn btn-outline btn-sm">
              <SlidersHorizontal size={16} aria-hidden="true" />顯示篩選條件{activeCount > 0 ? `（已選 ${activeCount}）` : ''}
            </label>
            <form action="/search" id="filters-form" className="filters-form">
              {q && <input type="hidden" name="q" value={q} />}
              {tag && <input type="hidden" name="tag" value={tag} />}
              {sort !== 'recommended' && <input type="hidden" name="sort" value={sort} />}
              <div className="filter-group">
                <b>商品分類</b>
                <label><input type="radio" name="category" value="" defaultChecked={!category} />全部<span className="n">{allCount}</span></label>
                {r.facets.categories.map((c) => (
                  <label key={c.slug}><input type="radio" name="category" value={c.slug} defaultChecked={category === c.slug} />{c.name}<span className="n">{c.count}</span></label>
                ))}
              </div>
              <div className="filter-group">
                <b>品牌</b>
                {r.facets.brands.map((b) => (
                  <label key={b.slug}><input type="checkbox" name="brand" value={b.slug} defaultChecked={brands.includes(b.slug)} />{b.name}<span className="n">{b.count}</span></label>
                ))}
              </div>
              <div className="filter-group">
                <b>價格範圍（最低有效報價）</b>
                <div className="price-inputs">
                  <input name="min" inputMode="numeric" pattern="\d*" placeholder="NT$ 最低" defaultValue={min ?? ''} aria-label="最低價格" />
                  <span>—</span>
                  <input name="max" inputMode="numeric" pattern="\d*" placeholder="NT$ 最高" defaultValue={max ?? ''} aria-label="最高價格" />
                </div>
              </div>
              <button type="submit" className="btn btn-ink btn-block">套用篩選</button>
            </form>
          </aside>

          {/* ── results ── */}
          <section aria-label="搜尋結果">
            <div className="results-head">
              <h1>{heading}<small>共 {r.total} 項商品</small></h1>
              <Suspense><SortSelect options={SORTS} value={sort in SORTS ? sort : 'recommended'} /></Suspense>
            </div>
            {pure && <div style={{ marginBottom: 'var(--sp-4)' }}><AnswerBlock seo={seo} title={`${heading}選購重點`} /></div>}
            <nav className="tabs" aria-label="快速分類">
              <Link href={href(base, { tag: undefined })} aria-current={!tag}>全部商品 <small>({tag ? '—' : r.total})</small></Link>
              {r.facets.tags.filter((t) => TAGS[t.tag]).map((t) => (
                <Link key={t.tag} href={href(base, { tag: t.tag })} aria-current={tag === t.tag}>{TAGS[t.tag]!.label} <small>({t.count})</small></Link>
              ))}
            </nav>
            {r.items.length === 0 ? (
              <div className="empty">沒有符合條件的商品。試試放寬價格範圍或<Link href="/search"><u>清除篩選</u></Link>。</div>
            ) : (
              <div className="pgrid pgrid-3">
                {r.items.map((p) => <ProductCard key={p.id} p={p} />)}
              </div>
            )}
            {r.pages > 1 && (
              <nav className="pager" aria-label="分頁">
                {r.page > 1 ? <Link href={href(base, { page: String(r.page - 1) })}><ChevronLeft size={16} />上一頁</Link> : <span className="disabled"><ChevronLeft size={16} />上一頁</span>}
                {Array.from({ length: r.pages }, (_, i) => i + 1).map((n) => (
                  <Link key={n} href={href(base, { page: String(n) })} aria-current={n === r.page ? 'page' : undefined}>{n}</Link>
                ))}
                {r.page < r.pages ? <Link href={href(base, { page: String(r.page + 1) })}>下一頁<ChevronRight size={16} /></Link> : <span className="disabled">下一頁<ChevronRight size={16} /></span>}
              </nav>
            )}
            {pure && <FaqBlock seo={seo} />}
            <p className="tiny muted" style={{ marginTop: 16 }}>價格為來源觀測值（合成資料），實際以商城頁面為準。「推薦排序」= 編輯推薦優先、再依上市日期，不依佣金。</p>
          </section>

          {/* ── right rail ── */}
          <aside className="search-aside" aria-label="快速工具">
            <div className="panel aside-box">
              <h3><Wrench size={18} aria-hidden="true" />快速工具</h3>
              <div className="aside-tools">
                <Link href="/compare"><GitCompareArrows size={22} aria-hidden="true" /><span><b>商品比較器</b><small>最多 4 款商品規格對比</small></span></Link>
                <Link href="/tools/budget"><Wallet size={22} aria-hidden="true" /><span><b>購物預算計算器</b><small>設定預算・三種組合</small></span></Link>
                <Link href="/tools/pc-builder"><Cpu size={22} aria-hidden="true" /><span><b>PC 配備搭配器</b><small>自訂組裝・檢查相容性</small></span></Link>
                <Link href="/tools/gifts"><Gift size={22} aria-hidden="true" /><span><b>送禮推薦</b><small>依場合與預算</small></span></Link>
                <Link href="/tools/advisor"><Sparkles size={22} aria-hidden="true" /><span><b>AI 購物顧問</b><small>說需求・附理由與來源</small></span></Link>
              </div>
            </div>
            <div className="panel aside-box">
              <h3><CalendarDays size={18} aria-hidden="true" />購物節日曆</h3>
              <ul className="calendar" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {festivals.map((e) => (
                  <li key={e.id}><span>{e.name}</span><span className="muted">{Number(e.starts_on.slice(5, 7))}/{Number(e.starts_on.slice(8))}{e.date_status === 'candidate' ? '・候選' : ''}</span></li>
                ))}
              </ul>
              <p className="tiny muted" style={{ marginTop: 8 }}><Link href="/calendar"><u>看完整日曆</u></Link>・候選日期會依官方公告核對。</p>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
