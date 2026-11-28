import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'SnowRealm Commerce — 探索好物・跨平台比價',
    short_name: 'SnowRealm',
    description: '跨平台比價、規格比較、總成本試算與選購指南。',
    lang: 'zh-TW',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#FAF8F3',
    theme_color: '#182F28',
    categories: ['shopping', 'lifestyle'],
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icons/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: '搜尋商品', url: '/search', icons: [{ src: '/icons/192', sizes: '192x192' }] },
      { name: '優惠探索', url: '/deals', icons: [{ src: '/icons/192', sizes: '192x192' }] },
      { name: '願望清單', url: '/wishlist', icons: [{ src: '/icons/192', sizes: '192x192' }] },
    ],
  };
}
