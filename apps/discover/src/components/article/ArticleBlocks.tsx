import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Info, Lightbulb, ListTree } from 'lucide-react';
import type { SearchItem } from '@sr/catalog';
import { headingId, tableOfContents, type PublicBlock as Block } from '@sr/content';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { ProductCard } from '@/components/ProductCard.tsx';
import { DEFAULT_MARKET } from '@/lib/db.ts';
import { money } from '@/lib/format.ts';

export type OwnLink = { linkId: string; offer: SearchItem['offers'][number] };

/** Creator articles keep the creator's own affiliate link; we never swap in the official one (SPEC §05). */
function CreatorProduct({ p, own, author }: { p: SearchItem; own: OwnLink | undefined; author: string }) {
  return (
    <article className="pcard">
      <div className="pcard-media"><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></div>
      <div className="pcard-body">
        <span className="pcard-title">{p.name}</span>
        {own ? (
          <>
            <div className="pcard-price"><b>{money(own.offer.price_minor, own.offer.currency)}</b><span>{own.offer.merchant_name.replace('合成', '')}</span></div>
            <a className="btn btn-ink btn-sm" href={`/go/${own.linkId}?p=creator_article&m=${DEFAULT_MARKET}`} rel="sponsored nofollow noopener" target="_blank">前往購買（{author} 的連結）</a>
          </>
        ) : <p className="small muted">作者未提供此商品的購買連結。</p>}
        <Link href={`/products/${p.id}`} className="small" style={{ textDecoration: 'underline' }}>查看跨平台比價（本站連結）</Link>
      </div>
    </article>
  );
}

const CALLOUT = {
  info: { Icon: Info, label: '補充' },
  warn: { Icon: AlertTriangle, label: '注意' },
  success: { Icon: CheckCircle2, label: '建議' },
} as const;

/** Fixed mapping block → element. No HTML from content is ever rendered. */
export function ArticleBlocks({ blocks, products, ownLinks, author }: {
  blocks: Block[]; products: Map<string, SearchItem>; ownLinks: Map<string, OwnLink> | null; author: string;
}) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'h2': return <h2 key={i} id={headingId(i)}>{b.text}</h2>;
          case 'h3': return <h3 key={i} id={headingId(i)}>{b.text}</h3>;
          case 'p': return <p key={i}>{b.text}</p>;
          case 'list': return <ul key={i}>{b.items.map((x, k) => <li key={k}>{x}</li>)}</ul>;
          case 'tip': return <aside key={i} className="article-tip"><Lightbulb size={18} aria-hidden="true" /><span>{b.text}</span></aside>;
          case 'callout': {
            const c = CALLOUT[b.variant];
            return <aside key={i} className={`callout callout-${b.variant}`} role="note"><c.Icon size={18} aria-hidden="true" /><span><b>{c.label}</b>{b.text}</span></aside>;
          }
          case 'quiz': return (
            <aside key={i} className="article-quiz" aria-label="小測驗">
              <b>小測驗：{b.question}</b>
              <ol type="A">{b.options.map((o, k) => <li key={k}>{o}</li>)}</ol>
              <small className="muted">創作者可在後台「創作者學院」作答並記錄結果；答案不會顯示在公開頁面。</small>
            </aside>
          );
          case 'product': {
            const p = products.get(b.product_id);
            if (!p) return <p key={i} className="unknown small">（此商品目前無法顯示）</p>;
            return (
              <figure key={i} className="article-product">
                {ownLinks ? <CreatorProduct p={p} own={ownLinks.get(p.id)} author={author} /> : <ProductCard p={p} />}
                {b.note && <figcaption><b>編輯備註：</b>{b.note}</figcaption>}
              </figure>
            );
          }
        }
      })}
    </>
  );
}

/** Table of contents built from blocks (no HTML parsing). Shown when there are 3+ headings. */
export function Toc({ blocks, variant }: { blocks: Block[]; variant: 'side' | 'inline' }) {
  const toc = tableOfContents(blocks);
  if (toc.length < 3) return null;
  const list = (
    <ol className="toc-list">
      {toc.map((t) => <li key={t.id} className={t.level === 3 ? 'sub' : ''}><a href={`#${t.id}`}>{t.text}</a></li>)}
    </ol>
  );
  return variant === 'side'
    ? <nav className="toc toc-side" aria-label="文章目錄"><b><ListTree size={16} aria-hidden="true" />目錄</b>{list}</nav>
    : <details className="toc toc-inline"><summary><ListTree size={16} aria-hidden="true" />文章目錄（{toc.length}）</summary>{list}</details>;
}
