import Link from 'next/link';
import { searchCatalog } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { decodeShare } from '@sr/tools/wishlist';
import { ProductCard } from '@/components/ProductCard.tsx';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { AddAll } from './AddAll.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '分享的願望清單', robots: { index: false, follow: true } };

/** Read-only view of a shared wishlist. The link carries product ids only; no account or owner info. */
export default async function SharedWishlist({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ids = decodeShare((await searchParams).l);
  const found = ids.length
    ? (await withPublic(await getDb(), (q) => searchCatalog(q, { market: DEFAULT_MARKET, ids, perPage: 48 }))).items
    : [];
  const byId = new Map(found.map((p) => [p.id, p]));
  const items = ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const missing = ids.length - items.length;

  return (
    <div className="wrap page-pad">
      <h1>分享的願望清單</h1>
      {ids.length === 0 ? (
        <p className="notice" style={{ marginTop: 12 }}>這個分享連結無效或已損毀。<Link href="/wishlist"><u>看我的願望清單</u></Link></p>
      ) : (
        <>
          <p className="muted" style={{ margin: '6px 0 16px' }}>朋友分享了 {ids.length} 項商品。價格是目前的報價，可能和對方分享時不同。</p>
          <div className="wish-tools"><AddAll ids={items.map((p) => p.id)} /></div>
          {missing > 0 && <p className="notice" style={{ marginBottom: 16 }}>有 {missing} 項商品已下架或不在這個市場販售。</p>}
          <div className="pgrid">{items.map((p) => <ProductCard key={p.id} p={p} />)}</div>
        </>
      )}
    </div>
  );
}
