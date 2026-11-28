'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Check, Download, Link2 } from 'lucide-react';
import { formatMinor, minorToDecimal } from '@sr/contracts/money'; // zod-free entry: keeps schemas out of the browser bundle
import { encodeShare, SHARE_MAX, wishlistCsv, wishlistJson, type WishlistRow } from '@sr/tools/wishlist';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { useWishlist, WishButton } from '@/components/client/lists.tsx';

interface P {
  id: string; name: string; brand: string; art: string; accent: string;
  variants: Array<{ offers: Array<{ price_minor: string; currency: string; merchant_name: string }> }>;
}

const bestOffer = (p: P) => p.variants.flatMap((v) => v.offers).sort((a, b) => (BigInt(a.price_minor) < BigInt(b.price_minor) ? -1 : 1))[0];

function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Toolbar({ ids, items }: { ids: string[]; items: Record<string, P | null> }) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const ready = ids.every((id) => id in items);
  const rows = (): WishlistRow[] => ids.flatMap((id) => {
    const p = items[id];
    if (!p) return [];
    const o = bestOffer(p);
    return [{ id, brand: p.brand, name: p.name, url: `${location.origin}/products/${id}`,
      price: o ? minorToDecimal(o.price_minor, o.currency) : null, currency: o?.currency ?? null, merchant: o?.merchant_name ?? null }];
  });
  const share = async () => {
    const url = `${location.origin}/wishlist/shared?l=${encodeShare(ids)}`;
    try {
      if (navigator.share) await navigator.share({ title: '我的願望清單', url });
      else await navigator.clipboard.writeText(url);
      setCopied('ok');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setCopied('fail');
    }
    setTimeout(() => setCopied(null), 2500);
  };
  const stamp = new Date().toISOString().slice(0, 10);
  return (
    <div className="wish-tools">
      <button type="button" className="btn btn-outline btn-sm" onClick={share}>
        {copied === 'ok' ? <Check size={15} aria-hidden="true" /> : <Link2 size={15} aria-hidden="true" />}
        {copied === 'ok' ? '已複製連結' : copied === 'fail' ? '無法複製' : '分享清單'}
      </button>
      <button type="button" className="btn btn-outline btn-sm" disabled={!ready} onClick={() => download(`wishlist-${stamp}.csv`, 'text/csv;charset=utf-8', wishlistCsv(rows()))}>
        <Download size={15} aria-hidden="true" />匯出 CSV
      </button>
      <button type="button" className="btn btn-outline btn-sm" disabled={!ready} onClick={() => download(`wishlist-${stamp}.json`, 'application/json', wishlistJson(rows()))}>
        <Download size={15} aria-hidden="true" />匯出 JSON
      </button>
      <span className="tiny muted" role="status">
        {ids.length > SHARE_MAX ? `分享連結只包含前 ${SHARE_MAX} 項。` : '分享連結只含商品代號，不含你的任何資料。'}
      </span>
    </div>
  );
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
    <>
      <Toolbar ids={ids} items={items} />
      <div className="pgrid">
        {ids.map((id) => {
          const p = items[id];
          if (p === undefined) return <div key={id} className="pcard" style={{ minHeight: 260 }} aria-busy="true" />;
          if (p === null) return <div key={id} className="pcard empty">此商品已下架 <WishButton productId={id} /></div>;
          const best = bestOffer(p);
          return (
            <article key={id} className="pcard">
              <div className="pcard-media">
                <div className="pcard-wish"><WishButton productId={id} /></div>
                <Link href={`/products/${id}`} tabIndex={-1} aria-hidden="true"><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></Link>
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
    </>
  );
}
