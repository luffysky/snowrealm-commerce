import { ScrollbarReveal } from '@/components/client/ScrollbarReveal.tsx';
import { THEME_INIT } from '@/components/client/ThemeToggle.tsx';
import type { Metadata, Viewport } from 'next';
import { Noto_Serif_TC } from 'next/font/google';
import { listCategories, listMarkets } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { Footer, Header } from '@/components/Chrome.tsx';
import { CompareTray } from '@/components/client/lists.tsx';
import { RegisterSW } from '@/components/client/RegisterSW.tsx';
import { getDb } from '@/lib/db.ts';
import { SITE_INDEXABLE, SITE_URL } from '@/lib/seo.ts';
import './globals.css';

// Performance (docs/perf.md): body text uses the device's own CJK font; each Noto weight adds ~108
// @font-face rules (~100 KB render-blocking CSS) plus font files. Only the brand serif is loaded,
// in the one weight headings use.
const serif = Noto_Serif_TC({ weight: ['700'], subsets: ['latin'], variable: '--font-serif-loaded', display: 'swap', preload: false });

export const metadata: Metadata = {
  title: { default: 'SnowRealm Commerce — 探索全球好物，用更聰明的方式購物', template: '%s · SnowRealm Commerce' },
  description: '跨平台比價、規格比較、商品總成本試算與來源可追溯的推薦。',
  applicationName: 'SnowRealm Commerce',
  appleWebApp: { capable: true, title: 'SnowRealm', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
  metadataBase: new URL(SITE_URL),
  // pre-launch: synthetic data must not be indexed until SITE_INDEXABLE=1 (Content Guardian: 未審核低價值頁 noindex)
  robots: { index: SITE_INDEXABLE, follow: SITE_INDEXABLE },
};
const BANNER = '開發預覽・全站品牌、商品、價格與商城皆為合成資料';

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#182F28' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { markets, categories } = await withPublic(await getDb(), async (q) => ({ markets: await listMarkets(q), categories: await listCategories(q) }));
  return (
    <html lang="zh-Hant-TW" className={serif.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_INIT }} /></head>
      <body>
        <a className="skip" href="#main">跳至主要內容</a>
        <div className="dev-banner" role="note" aria-label={BANNER}>
          <div className="marquee-track" aria-hidden="true">
            {[0, 1].map((g) => (
              <span key={g} className="marquee-group">
                {Array.from({ length: 8 }, (_, i) => <span key={i}>{BANNER}<span className="marquee-sep">✦</span></span>)}
              </span>
            ))}
          </div>
        </div>
        <Header markets={markets} categories={categories} />
        <main id="main">{children}</main>
        <Footer />
        <CompareTray />
        <RegisterSW />
        <ScrollbarReveal />
      </body>
    </html>
  );
}
