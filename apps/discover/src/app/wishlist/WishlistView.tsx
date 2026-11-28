'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { useWishlist, WishButton } from '@/components/client/lists.tsx';
import { formatMinor } from '@sr/contracts';

interface P {
  id: string; name: string; brand: string; art: string; accent: string;
  variants: Array<{ offers: Array<{ price_minor: string; currency: string; merchant_name: string }> }>;
}

export function WishlistView() {
  const ids = useWishlist();
  const [items, setItems] = useState<Record<string, P | null>>({});

  useEffect(() => {
    const missing = ids.filter((id) => !(id in items));
    if (!missing.length) return;
    let alive = true;
    Promise.all(missing.map(async (id) => {
      const r = await fetch(`/v1/products/${id}?market=TW`);
      return [id, r.ok ? ((await r.json()) as P) : null] as const;
    })).then((rows) => { if (alive) setItems((prev) => ({ ...prev, ...Object.fromEntries(rows) })); }).catch(() => {});
    return () => { alive = false; };
  }, [ids, items]);

  if (ids.length === 0) return <div className="empty">還沒有收藏。到商品卡片按 ♡ 即可加入。 <Link href="/search"><u>去逛逛</u></Link></div>;

  return (
    <div className="pgrid">
      {ids.map((id) => {
        const p = items[id];
        if (p === undefined) return <div key={id} className="pcard" style={{ minHeight: 260 }} aria-busy="true" />;
        if (p === null) return <div key={id} className="pcard empty">此商品已下架 <WishButton productId={id} /></div>;
        const offers = p.variants.flatMap((v) => v.offers).sort((a, b) => (BigInt(a.price_minor) < BigInt(b.price_minor) ? -1 : 1));
        const best = offers[0];
        return (
          <article key={id} className="pcard">
            <div className="pcard-media">
              <div className="pcard-wish"><WishButton productId={id} /></div>
              <Link href={`/products/${id}`}><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></Link>
            </div>
            <div className="pcard-body">
              <span className="tiny muted">{p.brand}</span>
              <Link href={`/products/${id}`} className="pcard-title">{p.name}</Link>
              <div className="pcard-price">{best ? <><b>{formatMinor(best.price_minor, best.currency)}</b><span>起</span></> : <span className="unknown">暫無有效報價</span>}</div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
