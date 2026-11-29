import { ThemeToggle } from './client/ThemeToggle.tsx';
import Link from 'next/link';
import { Suspense } from 'react';
import { BadgePercent, Bell, BookOpen, ChevronDown, Compass, GraduationCap, Grid2x2, Heart, Menu, Search, ShieldCheck, Sparkles, UserRound, Users, Wrench, X } from 'lucide-react';
import type { Market } from '@sr/catalog';
import { Landscape } from './art/Landscape.tsx';
import { Logo } from './art/Logo.tsx';
import { WishCount } from './client/lists.tsx';
import { NavMenu } from './client/NavMenu.tsx';
import { Icon } from './ui.tsx';

export function Header({ markets, categories }: { markets: Market[]; categories: Array<{ slug: string; name: string; icon: string }> }) {
  return (
    <header className="site-header">
      <Landscape variant="band" className="site-header-bg" />
      <div className="wrap header-row">
        <Suspense fallback={<span className="icon-link only-mobile" aria-hidden="true"><Menu size={22} /></span>}>
          <NavMenu className="mobile-menu only-mobile" label="開啟選單"
            summary={<><Menu size={22} aria-hidden="true" className="mm-open" /><X size={22} aria-hidden="true" className="mm-close" /></>}>
            <nav className="mobile-panel" aria-label="手機選單">
              <form action="/search" role="search" className="mobile-search">
                <label htmlFor="q-mobile" className="sr-only">搜尋商品</label>
                <Search size={18} aria-hidden="true" />
                <input id="q-mobile" name="q" placeholder="搜尋商品、品牌、規格…" maxLength={100} autoComplete="off" />
              </form>
              <p className="mobile-panel-h">探索</p>
              <Link href="/search"><Compass size={18} aria-hidden="true" />Discover 探索</Link>
              <Link href="/#tools"><Wrench size={18} aria-hidden="true" />購物工具</Link>
              <Link href="/journal"><BookOpen size={18} aria-hidden="true" />部落格</Link>
              <Link href="/deals"><BadgePercent size={18} aria-hidden="true" />優惠</Link>
              <Link href="/#creators"><Users size={18} aria-hidden="true" />創作者</Link>
              <Link href="/academy"><GraduationCap size={18} aria-hidden="true" />創作者學院</Link>
              <p className="mobile-panel-h">商品分類</p>
              <div className="mobile-cats">
                {categories.map((c) => <Link key={c.slug} href={`/search?category=${c.slug}`}><Icon name={c.icon} size={18} />{c.name}</Link>)}
              </div>
              <p className="mobile-panel-h">我的</p>
              <Link href="/wishlist"><Heart size={18} aria-hidden="true" />願望清單</Link>
              <Link href="/me"><UserRound size={18} aria-hidden="true" />買家中心</Link>
              <p className="tiny mobile-panel-note">市場：繁體中文・台灣（其他市場尚未開放）</p>
            </nav>
          </NavMenu>
        </Suspense>
        <Logo />
        <Link href="/search" className="pill-discover">Discover 探索</Link>
        <nav className="main-nav" aria-label="主要導覽">
          <Suspense fallback={<span><Grid2x2 size={17} aria-hidden="true" />商品分類</span>}>
          <NavMenu summary={<><Grid2x2 size={17} aria-hidden="true" />商品分類<ChevronDown size={14} aria-hidden="true" /></>}>
            <div className="nav-panel">
              {categories.map((c) => (
                <Link key={c.slug} href={`/search?category=${c.slug}`}><Icon name={c.icon} size={18} />{c.name}</Link>
              ))}
            </div>
          </NavMenu>
          </Suspense>
          <Link href="/#tools"><Wrench size={17} aria-hidden="true" />購物工具</Link>
          <Link href="/journal"><BookOpen size={17} aria-hidden="true" />部落格</Link>
          <Link href="/deals"><BadgePercent size={17} aria-hidden="true" />優惠</Link>
          <Link href="/#creators"><Users size={17} aria-hidden="true" />創作者</Link>
        </nav>
        <div className="header-actions">
          <label className="market-select">
            <span className="sr-only">市場</span>
            <select defaultValue="TW" aria-label="市場與語言" title="未核准市場預設關閉">
              {markets.map((m) => (
                <option key={m.id} value={m.id} disabled={m.status !== 'active'}>
                  {m.id === 'TW' ? '繁體中文・台灣' : `${m.name}（${m.status === 'disabled' ? '未開放' : '審核中'}）`}
                </option>
              ))}
            </select>
          </label>
          <Link href="/search" className="icon-link only-mobile" aria-label="搜尋"><Search size={20} /></Link>
          <ThemeToggle />
          <span className="icon-link hide-mobile" role="img" aria-label="通知（尚未開放）" title="通知（尚未開放）"><Bell size={20} aria-hidden="true" /></span>
          <Link href="/wishlist" className="icon-link" aria-label="願望清單"><Heart size={20} aria-hidden="true" /><WishCount /></Link>
          <Link href="/me" className="avatar" aria-label="買家中心（我的帳號）"><UserRound size={20} aria-hidden="true" /></Link>
        </div>
      </div>
    </header>
  );
}

const HOT = [
  ['電競筆電', '/search?q=電競'], ['輕薄筆電', '/search?category=laptops&tag=lightweight'], ['顯示卡', '/search?category=gpus'],
  ['降噪耳機', '/search?q=降噪'], ['相機', '/search?category=cameras'], ['露營裝備', '/search?category=outdoor'], ['學生推薦', '/search?tag=student'],
] as const;

export function SearchForm({ q, size = 'lg' }: { q?: string; size?: 'lg' | 'md' }) {
  return (
    <form className={`searchbox searchbox-${size}`} action="/search" role="search">
      <Search size={20} aria-hidden="true" className="searchbox-icon" />
      <label htmlFor={`q-${size}`} className="sr-only">搜尋商品</label>
      <input id={`q-${size}`} name="q" defaultValue={q} placeholder="搜尋商品、品牌、規格或使用情境…" maxLength={100} autoComplete="off" />
      <button type="submit" className="btn btn-ink">搜尋</button>
    </form>
  );
}

export function AdvisorChip() {
  return (
    <span className="advisor-chip" title="T04 AI 購物顧問：規劃中，未上線">
      <Sparkles size={20} aria-hidden="true" />
      <span><b>AI 購物顧問</b><small>即將推出</small></span>
    </span>
  );
}

export function HotSearches() {
  return (
    <div className="hot" aria-label="熱門搜尋">
      <span>熱門搜尋：</span>
      {HOT.map(([l, h]) => <Link key={l} href={h}>{l}</Link>)}
    </div>
  );
}

/** Compact landscape band with search (search + product pages). */
export function SearchBand({ q, title }: { q?: string; title?: string }) {
  return (
    <section className="search-band">
      <Landscape variant="band" className="search-band-bg" />
      <div className="wrap search-band-inner">
        {title && <p className="search-band-title">{title}</p>}
        <div className="search-band-row">
          <SearchForm q={q} />
          <AdvisorChip />
        </div>
        <HotSearches />
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <Landscape variant="footer" className="site-footer-bg" />
      <div className="wrap footer-grid">
        <div className="footer-brand">
          <Link href="/" className="logo logo-light" aria-label="SnowRealm Commerce 首頁">
            <svg width="40" height="25" viewBox="0 0 64 40" aria-hidden="true"><path d="M2 38 L22 8 L31 21 L40 6 L62 38 Z" fill="#B58A50" /></svg>
            <span className="logo-text"><span className="logo-name">SnowRealm</span><span className="logo-sub">Commerce</span></span>
          </Link>
          <p>探索・比較・選購・創作<br />更聰明的購物決策</p>
          <p className="disclosure">
            <ShieldCheck size={16} aria-hidden="true" /> 聯盟行銷揭露：部分連結為聯盟連結，你在外部商城購買時，商城可能支付佣金給本站或該內容的創作者，你支付的價格不變。
            交易、付款、物流與退貨由外部商城負責。排序不依佣金高低調整。
          </p>
        </div>
        <nav aria-label="探索">
          <h3>探索購物</h3>
          <Link href="/search">商品分類</Link><Link href="/search?tag=editor_pick">編輯推薦</Link><Link href="/#rankings">本站點擊排行</Link><Link href="/search?sort=newest">新品上市</Link><Link href="/journal">選購指南</Link>
        </nav>
        <nav aria-label="購物工具">
          <h3>購物工具</h3>
          <Link href="/compare">商品比較器</Link><Link href="/tools/budget">預算計算</Link><Link href="/tools/pc-builder">PC 配備搭配器</Link><Link href="/tools/gifts">送禮推薦</Link><Link href="/tools/advisor">AI 購物顧問</Link><Link href="/deals">優惠探索</Link><Link href="/calendar">購物節日曆</Link><Link href="/wishlist">願望清單</Link>
        </nav>
        <nav aria-label="關於">
          <h3>關於 SnowRealm</h3>
          <span>品牌故事</span><Link href="/academy">創作者學院</Link><span>聯盟行銷揭露</span><span>隱私權政策（草案）</span><span>服務條款（草案）</span>
        </nav>
        <div className="newsletter">
          <h3>訂閱 SnowRealm 電子報</h3>
          <p>每週精選好物、優惠活動與選購指南。</p>
          <form className="newsletter-form" aria-disabled="true">
            <input type="email" placeholder="輸入你的 Email" disabled aria-label="Email（即將開放）" />
            <button type="button" className="btn btn-gold" disabled>即將開放</button>
          </form>
        </div>
      </div>
      <div className="wrap footer-bottom">
        <span>© 2026 SnowRealm Commerce. 目前全站為合成資料，僅供開發驗收。</span>
        <span><Compass size={14} aria-hidden="true" /> 台灣（TWD）・繁體中文</span>
      </div>
    </footer>
  );
}
