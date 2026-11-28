import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { SearchItem } from '@sr/catalog';
import { money, specValue } from '@/lib/format.ts';
import { ProductArt } from './art/ProductArt.tsx';
import { CompareToggle, WishButton } from './client/lists.tsx';
import { MerchantMark, TagBadge } from './ui.tsx';

export function ProductCard({ p, showOffers = true, compact = false }: { p: SearchItem; showOffers?: boolean; compact?: boolean }) {
  const href = `/products/${p.id}`;
  const tag = p.tags[0];
  return (
    <article className={`pcard ${compact ? 'pcard-compact' : ''}`}>
      <div className="pcard-media">
        {tag && <TagBadge tag={tag} />}
        <div className="pcard-wish"><WishButton productId={p.id} /></div>
        <Link href={href} tabIndex={-1} aria-hidden="true"><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></Link>
      </div>
      <div className="pcard-body">
        <Link href={href} className="pcard-title">{p.name}</Link>
        {!compact && <p className="pcard-summary">{p.summary}</p>}
        {!compact && p.specs.length > 0 && (
          <ul className="spec-chips">
            {p.specs.map((s) => {
              const v = specValue(s.value, s.unit);
              return v ? <li key={s.label} title={s.label}>{v}</li> : null;
            })}
          </ul>
        )}
        <div className="pcard-price">
          {p.best_price_minor && p.currency
            ? <><b>{money(p.best_price_minor, p.currency)}</b><span>起</span></>
            : <span className="unknown">此市場暫無有效報價</span>}
        </div>
        {showOffers && !compact && p.offers.length > 0 && (
          <details className="pcard-offers" open>
            <summary>{p.offer_count} 個平台比價</summary>
            <ul>
              {p.offers.slice(0, 3).map((o) => (
                <li key={o.id}><MerchantMark provider={o.provider} name={o.merchant_name} /><span>{money(o.price_minor, o.currency)}</span></li>
              ))}
            </ul>
          </details>
        )}
        <div className="pcard-actions">
          {!compact && <CompareToggle variantId={p.variant_id} productId={p.id} name={p.name} label="比較" />}
          <Link href={href} className="btn btn-ink btn-sm">{compact ? '查看比價' : '查看詳情與比價'}<ChevronRight size={16} aria-hidden="true" /></Link>
        </div>
      </div>
    </article>
  );
}
