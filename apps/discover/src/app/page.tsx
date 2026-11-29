import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Link from 'next/link';
import {
  ArrowRight, BadgePercent, CalendarDays, ChartNoAxesColumn, ChevronRight, Compass, Cpu, Flame, Gift, GitCompareArrows, Heart,
  LayoutGrid, Medal, Monitor, Radar, Scale, ShieldCheck, Sparkles, Users, Wallet, Wand2,
} from 'lucide-react';
import { clickRanking, listCategories, searchCatalog } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { Landscape } from '@/components/art/Landscape.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { HotSearches, SearchForm } from '@/components/Chrome.tsx';
import { ProductCard } from '@/components/ProductCard.tsx';
import { Carousel } from '@/components/client/Carousel.tsx';
import { HeroCarousel, type HeroSlide } from '@/components/client/HeroCarousel.tsx';
import { Icon } from '@/components/ui.tsx';
import { DEFAULT_MARKET, getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { listJournal } from '@sr/content';
import { getPublishedSeo } from '@sr/seo';
import { FaqBlock } from '@/components/SeoBlocks.tsx';
import { publishedSeo, seoMetadata } from '@/lib/seo.ts';
import { ArticleCard } from '@/components/ArticleCard.tsx';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return seoMetadata({
    title: 'SnowRealm Commerce — 探索全球好物，用更聰明的方式購物',
    description: '跨平台比價、規格比較、商品總成本試算與來源可追溯的選購指南。',
    path: '/',
  }, await publishedSeo('home', 'home'));
}

/** Home banner slides. Images live in public/banners/; copy is honest about what is live vs coming soon. */
const HERO_SLIDES: HeroSlide[] = [
  { key: 'discover', image: '/banners/hero-1.webp', position: '70% center', eyebrow: 'DISCOVER · COMPARE · CHOOSE SMARTER',
    title: '探索全球好物，用更聰明的方式購物', sub: '跨平台比價、規格逐欄對齊、總成本一目了然；來源沒有的資訊標示為未知，不替你猜。',
    ctas: [{ label: '開始探索', href: '/search', primary: true }, { label: '規格比較', href: '/compare' }] },
  { key: 'advisor', image: '/banners/hero-2.webp', position: '85% center', eyebrow: 'AI 購物顧問・即將推出',
    title: '告訴我需求、預算與情境，為你整理最適合的選擇', sub: 'AI 顧問上線前，先用預算計算與規格比較，依據都看得見。',
    ctas: [{ label: '預算計算', href: '/tools/budget', primary: true }, { label: '選購指南', href: '/journal' }] },
  { key: 'gifts', image: '/banners/hero-3.webp', position: '35% center', eyebrow: '年終送禮季',
    title: '依場合、興趣與預算，找到剛剛好的禮物', sub: '不需要姓名或生日；附上推薦理由，搭配有期限的優惠一起看。',
    ctas: [{ label: '送禮推薦', href: '/tools/gifts', primary: true }, { label: '優惠探索', href: '/deals' }] },
  { key: 'pc', image: '/banners/hero-4.webp', position: '75% center', eyebrow: 'PC 配備搭配器',
    title: '打造你的理想電腦，相容性一次檢查', sub: '腳位、記憶體、機殼尺寸與電源餘裕自動比對；缺規格就標示無法確認。',
    ctas: [{ label: '開始組裝', href: '/tools/pc-builder', primary: true }, { label: '看顯示卡', href: '/search?category=gpus' }] },
];

/** Only reference banner files that exist: a missing file 404s, and in dev every 404 triggers a full reload. */
function heroSlides(): HeroSlide[] {
  const has = (f: string) => existsSync(join(process.cwd(), 'public', f));
  return HERO_SLIDES.map((s) => {
    const image = s.image && has(s.image) ? s.image : undefined;
    const small = image?.replace(/\.webp$/, '-960.webp');
    return { ...s, image, imageSmall: small && has(small) ? small : undefined };
  });
}

const COLLECTIONS = [
  { title: '筆電選購指南', sub: '工作・創作・遊戲一次搞定', href: '/search?category=laptops', art: 'laptop', accent: '#3D8BC9' },
  { title: '攝影創作專區', sub: '相機・鏡頭・配件', href: '/search?category=cameras', art: 'camera', accent: '#8D6E63' },
  { title: '質感居家生活', sub: '打造理想的生活空間', href: '/search?category=home', art: 'lamp', accent: '#B58A50' },
  { title: '旅行裝備精選', sub: '輕裝出發・探索世界', href: '/search?category=outdoor', art: 'tent', accent: '#A1887F' },
  { title: '電競升級', sub: '顯示卡・手把・鍵盤', href: '/search?category=gaming', art: 'controller', accent: '#263238' },
];

const TOOL_TILES = [
  { icon: GitCompareArrows, name: '商品比較器', sub: '規格・價格一次比較', href: '/compare' },
  { icon: Scale, name: '跨平台比價', sub: '多通路價格與總成本', href: '/search' },
  { icon: Medal, name: '本站點擊排行', sub: '方法公開，非銷量', href: '/#rankings' },
  { icon: Heart, name: '願望清單', sub: '收藏追蹤・存在本機', href: '/wishlist' },
  { icon: BadgePercent, name: '優惠探索', sub: '有期限・過期下架', href: '/deals' },
  { icon: Wallet, name: '購物預算計算器', sub: '控管預算・最佳搭配', href: '/tools/budget' },
  { icon: Cpu, name: 'PC 配備搭配器', sub: '組裝清單・相容性檢查', href: '/tools/pc-builder' },
  { icon: Wand2, name: 'AI 購物顧問', sub: '依需求給出建議', href: '/tools/advisor' },
  { icon: Gift, name: '送禮推薦', sub: '場合・興趣・預算', href: '/tools/gifts' },
];

const GUIDES = [
  { tag: '選購入口', title: '筆電怎麼選：工作、創作、遊戲', sub: '依用途篩選規格與價格', href: '/search?category=laptops', art: 'laptop', accent: '#4C7A9B' },
  { tag: '選購入口', title: '影像創作者的相機入門', sub: '全片幅與 APS-C 怎麼挑', href: '/search?category=cameras', art: 'camera', accent: '#37474F' },
  { tag: '選購入口', title: '輕裝露營：從新手到進階', sub: '帳篷、背包與隨身咖啡', href: '/search?category=outdoor', art: 'tent', accent: '#A1887F' },
  { tag: '選購入口', title: '高效率桌面配置', sub: '鍵盤、手把、檯燈一次升級', href: '/search?category=gaming', art: 'keyboard', accent: '#6D4C41' },
];

export default async function Home() {
  const db = await getDb();
  const data = await withPublic(db, async (q) => ({
    categories: await listCategories(q),
    picks: (await searchCatalog(q, { market: DEFAULT_MARKET, tag: 'editor_pick', perPage: 10 })).items,
    all: (await searchCatalog(q, { market: DEFAULT_MARKET, perPage: 48 })).items,
    ranking: await clickRanking(q, DEFAULT_MARKET, 30, 5),
    articles: await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 4 }),
    seo: await getPublishedSeo(q, OFFICIAL_TENANT_SLUG, 'home', 'home'),
    creators: (await q.query<{ name: string; slug: string; site_slug: string | null; tagline: string | null }>(
      `select t.name, t.slug, s.slug as site_slug, s.published->>'tagline' as tagline
         from tenants t left join sites s on s.tenant_id = t.id and s.status = 'published'
        where t.kind = 'creator' and t.status = 'active' order by t.name`)).rows,
  }));
  const multi = [...data.all].sort((a, b) => b.offer_count - a.offer_count).slice(0, 10);
  const fresh = [...data.all].sort((a, b) => (b.released_at ?? '').localeCompare(a.released_at ?? '')).slice(0, 6);
  const rankArt = new Map(data.all.map((p) => [p.id, p]));

  return (
    <>
      {/* ── hero ── */}
      <h1 className="sr-only">SnowRealm Commerce：探索全球好物，用更聰明的方式購物</h1>
      <HeroCarousel slides={heroSlides()} backdrop={<Landscape variant="hero" />}>
        <SearchForm size="lg" />
        <HotSearches />
      </HeroCarousel>

      {/* ── tool strip ── */}
      <div className="tool-strip">
        <Link href="/search"><Scale size={28} aria-hidden="true" /><span><b>跨平台比價</b><small>一次掌握多平台價格</small></span></Link>
        <Link href="/compare"><GitCompareArrows size={28} aria-hidden="true" /><span><b>規格比較</b><small>未知就標未知</small></span></Link>
        <Link href="/tools/budget"><Wallet size={28} aria-hidden="true" /><span><b>預算計算</b><small>三種組合・總成本</small></span></Link>
        <Link href="/tools/pc-builder"><Cpu size={28} aria-hidden="true" /><span><b>PC 配備搭配器</b><small>相容性檢查</small></span></Link>
        <Link href="/tools/gifts"><Gift size={28} aria-hidden="true" /><span><b>送禮推薦</b><small>不需個資</small></span></Link>
        <Link href="/tools/advisor"><Sparkles size={28} aria-hidden="true" /><span><b>AI 購物顧問</b><small>一句話說需求</small></span></Link>
      </div>

      <div className="wrap">
        {/* ── categories ── */}
        <section className="section">
          <div className="section-head">
            <div><h2><LayoutGrid size={22} aria-hidden="true" />探索商品分類</h2></div>
            <Link className="more" href="/search">全部商品 <ChevronRight size={16} /></Link>
          </div>
          <div className="cat-grid">
            {data.categories.map((c) => (
              <Link key={c.slug} href={`/search?category=${c.slug}`} className="cat-tile">
                <span className="cat-ico"><Icon name={c.icon} size={26} /></span>
                <span>{c.name}</span>
                <small>{c.product_count} 項</small>
              </Link>
            ))}
          </div>
        </section>

        {/* ── collections ── */}
        <section className="section">
          <div className="section-head">
            <div><h2><Compass size={22} aria-hidden="true" />主題精選合集</h2><p className="sub">依情境找商品，從合集開始探索</p></div>
          </div>
          <div className="collections">
            {COLLECTIONS.map((c) => (
              <Link key={c.title} href={c.href} className="collection">
                <ProductArt kind={c.art} accent={c.accent} />
                <span className="collection-text"><span><b>{c.title}</b><small>{c.sub}</small></span><span className="collection-go"><ArrowRight size={16} /></span></span>
              </Link>
            ))}
          </div>
        </section>

        {/* ── editor picks ── */}
        <section className="section">
          <div className="section-head">
            <div><h2><Sparkles size={22} aria-hidden="true" />編輯精選・本週推薦</h2><p className="sub">編輯挑選的入口，排序不受佣金影響</p></div>
            <Link className="more" href="/search?tag=editor_pick">查看更多精選 <ChevronRight size={16} /></Link>
          </div>
          <Carousel label="編輯精選・本週推薦" interval={4500}>
            {data.picks.map((p) => <ProductCard key={p.id} p={p} compact />)}
          </Carousel>
        </section>

        {/* ── multi-platform ── */}
        <section className="section">
          <div className="section-head">
            <div><h2><Flame size={22} aria-hidden="true" />多平台比價精選</h2><p className="sub">同一商品在多個通路的有效報價，最低價在前</p></div>
            <Link className="more" href="/search?sort=price_asc">依價格瀏覽 <ChevronRight size={16} /></Link>
          </div>
          <Carousel label="多平台比價精選" interval={6000}>
            {multi.map((p) => <ProductCard key={p.id} p={p} />)}
          </Carousel>
        </section>

        {/* ── tools ── */}
        <section className="section" id="tools">
          <div className="tools-banner">
            <div className="tools-hero">
              <Landscape variant="hero" />
              <h2>八大購物工具</h2>
              <p>從規劃到比較，讓每一筆消費更聰明。</p>
              <div><Link href="/compare" className="btn btn-ink btn-sm">立即使用工具 <ChevronRight size={16} /></Link></div>
            </div>
            <div className="tools-grid">
              {TOOL_TILES.map((t) => {
                const inner = (
                  <>
                    <t.icon size={26} aria-hidden="true" />
                    <span><b>{t.name}<span className={`status ${t.href ? 'status-live' : 'status-soon'}`}>{t.href ? '可用' : '規劃中'}</span></b><small>{t.sub}</small></span>
                  </>
                );
                return t.href ? <Link key={t.name} href={t.href} className="tool-tile">{inner}</Link> : <div key={t.name} className="tool-tile soon">{inner}</div>;
              })}
            </div>
          </div>
        </section>

        {/* ── new + ranking ── */}
        <section className="section">
          <div className="split">
            <div>
              <div className="section-head">
                <div><h2><BadgePercent size={22} aria-hidden="true" />新品上市</h2><p className="sub">依上市日期排序</p></div>
                <Link className="more" href="/search?sort=newest">更多新品 <ChevronRight size={16} /></Link>
              </div>
              <div className="pgrid pgrid-3">
                {fresh.map((p) => <ProductCard key={p.id} p={p} compact />)}
              </div>
            </div>
            <div id="rankings">
              <div className="section-head">
                <div><h2><ChartNoAxesColumn size={22} aria-hidden="true" />本站點擊排行</h2><p className="sub">近 30 天本站外連點擊數，<b>不是</b>全市場銷量</p></div>
              </div>
              {data.ranking.length === 0 ? (
                <div className="empty">近 30 天還沒有點擊資料。點任一商品的「前往購買」後，這裡會出現排行。</div>
              ) : (
                <ol className="rank-list panel">
                  {data.ranking.map((r, i) => {
                    const p = rankArt.get(r.product_id);
                    return (
                      <li key={r.variant_id}>
                        <span className="rank-no">{i + 1}</span>
                        {p ? <ProductArt kind={p.art} accent={p.accent} /> : <span />}
                        <Link href={`/products/${r.product_id}`}><b>{r.name}</b><br /><span className="muted small">{r.label}</span></Link>
                        <span className="small muted">{r.clicks} 次點擊</span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        </section>

        {/* ── guides ── */}
        <section className="section">
          <div className="section-head">
            <div><h2><CalendarDays size={22} aria-hidden="true" />編輯內容・深度選購指南</h2><p className="sub">依規格與總成本整理的選購建議；創作者文章經官方推薦審核後收錄</p></div>
            <Link className="more" href="/journal">前往選購指南 <ChevronRight size={16} /></Link>
          </div>
          <div className="guide-grid">
            {data.articles.length
              ? data.articles.map((a) => <ArticleCard key={a.id} a={a} />)
              : GUIDES.map((g) => (
                <Link key={g.title} href={g.href} className="guide">
                  <div className="guide-media"><ProductArt kind={g.art} accent={g.accent} /><span className="tag tag-gold">{g.tag}</span></div>
                  <div className="guide-body"><b>{g.title}</b><small>{g.sub}</small></div>
                </Link>
              ))}
          </div>
        </section>

        {/* ── creators + market radar ── */}
        <section className="section" id="creators">
          <div className="split">
            <div>
              <div className="section-head">
                <div><h2><Users size={22} aria-hidden="true" />推薦創作者・跟著達人發現好物</h2><p className="sub">創作者使用自己的聯盟帳號；本站不抽佣、不代收</p></div>
              </div>
              <div className="creator-row">
                {data.creators.map((c) => c.site_slug ? (
                  <Link key={c.slug} href={`/c/${c.site_slug}`} className="creator">
                    <span className="creator-avatar" aria-hidden="true">{c.name.slice(0, 1)}</span>
                    <b>{c.name}</b>
                    <small>{c.tagline || '看創作者的選物'}</small>
                  </Link>
                ) : (
                  <div key={c.slug} className="creator">
                    <span className="creator-avatar" aria-hidden="true">{c.name.slice(0, 1)}</span>
                    <b>{c.name}</b>
                    <small>品牌站尚未公開</small>
                  </div>
                ))}
                <Link href="/academy" className="creator cta">
                  <span className="creator-avatar" aria-hidden="true">＋</span>
                  <b>成為創作者</b>
                  <small>先看創作者學院：自己的聯盟連結、合作揭露、品牌站</small>
                </Link>
              </div>
            </div>
            <div className="panel radar">
              <Landscape variant="hero" />
              <h3><Radar size={22} aria-hidden="true" />Market Radar 市場雷達</h3>
              <p className="small muted">市場趨勢需經來源與授權審核後才會顯示數據；以下為年度內容日曆候選，依各地實際日期核對。</p>
              <ul>
                <li><span>雙十一・黑色星期五・Cyber Monday</span><span>11 月</span></li>
                <li><span>雙十二・聖誕節</span><span>12 月</span></li>
                <li><span>新年／年貨・情人節・農曆新年</span><span>1–3 月</span></li>
              </ul>
            </div>
          </div>
        </section>

        <FaqBlock seo={data.seo} />

        {/* ── trust ── */}
        <div className="trust">
          <div><Compass size={30} aria-hidden="true" /><span><b>全球商品探索</b><small>多通路報價，來源時間可見</small></span></div>
          <div><Scale size={30} aria-hidden="true" /><span><b>客觀比較分析</b><small>未知規格與費用不猜測</small></span></div>
          <div><Sparkles size={30} aria-hidden="true" /><span><b>排序不受佣金影響</b><small>推薦方法公開</small></span></div>
          <div><Users size={30} aria-hidden="true" /><span><b>創作者真實分享</b><small>保留原作者連結</small></span></div>
          <div><ShieldCheck size={30} aria-hidden="true" /><span><b>安全透明導購</b><small>不代收付款・不代收佣金</small></span></div>
        </div>
      </div>
    </>
  );
}
