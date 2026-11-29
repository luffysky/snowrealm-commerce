import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  BadgeCheck, Calculator, ChevronRight, Clock, Crown, ExternalLink, Home, Info, PackageCheck, Percent, ReceiptText,
  RotateCcw, ShieldCheck, ThumbsDown, ThumbsUp, Truck,
} from 'lucide-react';
import { conditionComparison, durabilityEvidence, getProduct, publicLinksForOffers, relatedProducts, reviewSummary } from '@sr/catalog';
import { EvidenceSection } from '@/components/EvidenceSection.tsx';
import { ProblemError, Uuid } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { totalCost, type TotalCostLine } from '@sr/tools';
import { Landscape } from '@/components/art/Landscape.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { SearchBand } from '@/components/Chrome.tsx';
import { CompareButton, WishButton } from '@/components/client/lists.tsx';
import { ProductCard } from '@/components/ProductCard.tsx';
import { Icon, MerchantMark, TagBadge, TAGS } from '@/components/ui.tsx';
import { DEFAULT_MARKET, getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { seoMetadata, SITE_URL } from '@/lib/seo.ts';
import { getPublishedSeo } from '@sr/seo';
import { minorExponent } from '@sr/contracts';
import { AnswerBlock, FaqBlock, JsonLd } from '@/components/SeoBlocks.tsx';

/** Schema.org wants a decimal string; convert from minor units without floats. */
function minorToDecimal(minor: string, currency: string): string {
  const e = minorExponent(currency);
  const v = BigInt(minor);
  if (e === 0) return v.toString();
  const base = 10n ** BigInt(e);
  return `${v / base}.${(v % base).toString().padStart(e, '0')}`;
}
import { money, specValue, when } from '@/lib/format.ts';

export const dynamic = 'force-dynamic';

async function load(id: string) {
  if (!Uuid.safeParse(id).success) return null;
  try {
    return await withPublic(await getDb(), async (q) => {
      const product = await getProduct(q, id, DEFAULT_MARKET);
      const offerIds = product.variants.flatMap((v) => v.offers.map((o) => o.id));
      const links = await publicLinksForOffers(q, OFFICIAL_TENANT_SLUG, offerIds);
      const cost = offerIds.length ? await totalCost(q, { offer_ids: offerIds, market: DEFAULT_MARKET }) : { lines: [], warnings: [] };
      const related = await relatedProducts(q, id, DEFAULT_MARKET, 5);
      const seo = await getPublishedSeo(q, OFFICIAL_TENANT_SLUG, 'product', id);
      const evidence = {
        conditions: await conditionComparison(q, id, DEFAULT_MARKET),
        durability: await durabilityEvidence(q, id),
        reviews: await reviewSummary(q, id, DEFAULT_MARKET),
      };
      return { product, links, cost, related, seo, evidence };
    });
  } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const data = await load(id);
  if (!data) return { title: '找不到商品' };
  const p = data.product;
  return seoMetadata({
    title: `${p.name} 價格比較與規格`,
    description: `${p.name}（${p.brand}）跨平台比價、規格與總成本試算。${p.summary ?? ''}`.slice(0, 160),
    path: `/products/${id}`,
  }, data.seo);
}

const SPEC_ICON: Record<string, string> = {
  cpu: 'cpu', gpu: 'gpu', ram_gb: 'memory', storage_gb: 'box', display_in: 'monitor', refresh_hz: 'monitor', weight_kg: 'weight', weight_g: 'weight',
  battery_wh: 'battery', battery_h: 'battery', vram_gb: 'memory', tdp_w: 'zap', power_w: 'zap', length_mm: 'ruler', connection: 'wifi', connectivity: 'wifi',
  sensor: 'aperture', megapixels: 'aperture', video: 'video', waterproof_mm: 'droplet', capacity_l: 'box', capacity_ml: 'box', capacity: 'box', volume_ml: 'droplet',
};

function shippingCell(line: TotalCostLine | undefined) {
  const c = line?.components.find((x) => x.kind === 'shipping');
  if (!c) return <span className="unknown">未提供</span>;
  if (c.amount_minor === null) return <span className="unknown">未知</span>;
  if (c.amount_minor === '0') return '免運';
  return `約 ${money(c.amount_minor, line!.currency)}`;
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const data = await load((await params).id);
  if (!data) notFound();
  const { product: p, links, cost, related, seo } = data;
  const primary = p.variants[0]!;
  const allOffers = p.variants.flatMap((v) => v.offers.map((o) => ({ ...o, variant: v })))
    .sort((a, b) => (BigInt(a.price_minor) < BigInt(b.price_minor) ? -1 : 1));
  const best = allOffers[0];
  const bestLine = best ? cost.lines.find((l) => l.offer_id === best.id) : undefined;
  const bestVariantLabel = best ? best.variant.label : null;
  const officialWarranty = data.evidence.durability.find((d) => d.variant_label === bestVariantLabel)?.items.find((i) => i.kind === 'warranty_official')?.value ?? null;
  const bestLink = best ? links.get(best.id) : undefined;
  const multiVariant = p.variants.length > 1;
  const specLine = p.highlights.map((h) => h.value).join('｜');
  const lastObserved = allOffers.reduce((m, o) => (o.observed_at > m ? o.observed_at : m), '');

  return (
    <>
      <SearchBand />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'Product', name: p.name, brand: { '@type': 'Brand', name: p.brand }, model: p.model,
        description: seo?.answer_summary || p.summary || undefined, category: p.category.name,
        ...(allOffers.length ? { offers: { '@type': 'AggregateOffer', priceCurrency: allOffers[0]!.currency, offerCount: allOffers.length,
          lowPrice: minorToDecimal(allOffers[0]!.price_minor, allOffers[0]!.currency),
          highPrice: minorToDecimal(allOffers[allOffers.length - 1]!.price_minor, allOffers[0]!.currency) } } : {}),
      }} />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: '首頁', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name: p.category.name, item: `${SITE_URL}/search?category=${p.category.slug}` },
          { '@type': 'ListItem', position: 3, name: p.name },
        ] }} />
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑">
          <Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link><Link href="/">首頁</Link><ChevronRight size={14} />
          <Link href={`/search?category=${p.category.slug}`}>{p.category.name}</Link><ChevronRight size={14} /><span>{p.name}</span>
        </nav>

        {/* ── top ── */}
        <div className="pdp-top">
          <div className="gallery">
            <div className="thumbs" aria-hidden="true">
              <ProductArt kind={p.art} accent={p.accent} />
              <ProductArt kind={p.art} accent="#62756B" />
              <ProductArt kind={p.art} accent="#B58A50" />
            </div>
            <div className="gallery-main">
              <ProductArt kind={p.art} accent={p.accent} label={`${p.name} 示意圖（非實拍）`} priority />
              {p.tags[0] && <TagBadge tag={p.tags[0]} />}
            </div>
          </div>

          <div>
            <div className="pdp-chips">
              <Link href={`/search?q=${encodeURIComponent(p.brand.replace(/（合成）$/, ''))}`}>{p.brand}</Link>
              <Link href={`/search?category=${p.category.slug}`}>{p.category.name}</Link>
              {p.tags.map((t) => TAGS[t] && <Link key={t} href={`/search?tag=${t}`}>{TAGS[t].label}</Link>)}
            </div>
            <h1 className="pdp-title">{p.name}</h1>
            {specLine && <p className="pdp-specline">{specLine}</p>}
            {p.summary && <p className="pdp-summary">{p.summary}</p>}
            <p className="tiny muted" style={{ marginTop: 6 }}>型號 {p.model}・圖片為示意插畫，非實拍</p>
            {p.highlights.length > 0 && (
              <div className="highlights">
                {p.highlights.slice(0, 4).map((h) => (
                  <div key={h.label} className="highlight"><Icon name={h.icon} size={26} /><b>{h.label}</b><small>{h.value}</small></div>
                ))}
              </div>
            )}
          </div>

          <aside className="pdp-buy" aria-label="購買入口">
            <div className="pdp-buy-actions">
              <WishButton productId={p.id} label />
              <CompareButton variantId={primary.id} productId={p.id} name={p.name} />
            </div>
            <div className="panel best-box">
              {best ? (
                <>
                  <span className="tag tag-gold best-label"><Crown size={14} aria-hidden="true" />目前最低價</span>
                  <div className="best-price">{money(best.price_minor, best.currency)}<small>起</small></div>
                  <p className="small muted">{best.merchant_name}{multiVariant ? `・${best.variant.label}` : ''}・觀測於 {when(best.observed_at)}</p>
                  {bestLink ? (
                    <a className="btn btn-ink btn-lg btn-block" href={`/go/${bestLink}?p=pdp_best&m=${DEFAULT_MARKET}`} rel="sponsored nofollow noopener" target="_blank">
                      <ExternalLink size={18} aria-hidden="true" />前往購買（{best.merchant_name.replace('合成', '')}）
                    </a>
                  ) : <p className="small muted">尚無經審核的購買連結</p>}
                </>
              ) : <p className="unknown">此市場暫無有效報價</p>}
            </div>
            <p className="disclose"><Info size={18} aria-hidden="true" />這是聯盟導購連結，透過連結購買不會增加你的費用，並可支持 SnowRealm 持續提供更好的比價與內容工具。交易與售後由外部商城負責。</p>
          </aside>
        </div>

        <AnswerBlock seo={seo} />

        <nav className="pdp-tabs" aria-label="頁面區塊">
          <a href="#prices">價格比較</a><a href="#specs">商品規格</a><a href="#review">專業評測</a><a href="#proscons">優缺點分析</a><a href="#related">相關推薦</a>
        </nav>

        {/* ── specs / prices / cost ── */}
        <div className="pdp-row">
          <section className="panel box spec-panel" id="specs">
            <h2>產品規格總覽</h2>
            {multiVariant && <p className="tiny muted" style={{ marginBottom: 6 }}>顯示「{primary.label}」；其他規格請見比較。</p>}
            <ul className="spec-list">
              {primary.specs.map((s) => (
                <li key={s.key}><Icon name={SPEC_ICON[s.key] ?? 'box'} size={16} /><span>{s.label}</span><b style={{ fontWeight: 500 }}>{specValue(s.value, s.unit)}</b></li>
              ))}
              {primary.specs.length === 0 && <li><span /><span className="unknown">來源未提供規格</span></li>}
            </ul>
            {multiVariant && <Link className="btn btn-outline btn-sm" style={{ marginTop: 10 }} href={`/compare?${p.variants.map((v) => `v=${v.id}`).join('&')}`}>比較所有規格</Link>}
            {p.source && <p className="tiny muted" style={{ marginTop: 10 }}>來源：{p.source.provider}・授權 {p.source.license}</p>}
          </section>

          <section className="panel box" id="prices">
            <h2>跨平台價格比較 <small>共 {allOffers.length} 個銷售通路{lastObserved && `・最後更新 ${when(lastObserved)}`}</small></h2>
            {allOffers.length === 0 ? <div className="empty">此市場暫無有效報價</div> : (
              <div className="table-scroll">
                <table className="offers-table">
                  <thead><tr><th>通路</th>{multiVariant && <th>規格</th>}<th>售價</th><th>運費</th><th>預估到貨</th><th>優惠與備註</th><th><span className="sr-only">購買</span></th></tr></thead>
                  <tbody>
                    {allOffers.map((o, i) => {
                      const line = cost.lines.find((l) => l.offer_id === o.id);
                      const link = links.get(o.id);
                      return (
                        <tr key={o.id} className={i === 0 ? 'best' : ''}>
                          <td><MerchantMark provider={o.provider} name={o.merchant_name} />{i === 0 && <span className="best-pill">最低價</span>}</td>
                          {multiVariant && <td className="small">{o.variant.label}</td>}
                          <td className="price">{money(o.price_minor, o.currency)}</td>
                          <td>{shippingCell(line)}</td>
                          <td className="small">{o.delivery_note ?? <span className="unknown">未提供</span>}</td>
                          <td className="promo">{o.promo_note ?? '—'}</td>
                          <td>{link ? <a className="btn btn-ink btn-sm" href={`/go/${link}?p=pdp_table&m=${DEFAULT_MARKET}`} rel="sponsored nofollow noopener" target="_blank">前往購買<ExternalLink size={14} aria-hidden="true" /></a> : <span className="tiny muted">無連結</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {p.expired_offer_count > 0 && <p className="tiny muted" style={{ marginTop: 8 }}>另有 {p.expired_offer_count} 筆過期報價已下架，不列入比較。</p>}
            {cost.warnings.map((w) => <p key={w} className="notice" style={{ marginTop: 8 }}>{w}</p>)}
          </section>

          <div className="stack">
            <section className="panel box">
              <h2><Calculator size={20} aria-hidden="true" />總成本試算 {best && <small>（{best.merchant_name.replace('合成', '')} 最低價）</small>}</h2>
              {bestLine ? (
                <>
                  <ul className="cost-list">
                    <li><span><ReceiptText size={16} />商品價格</span><span>{money(bestLine.price_minor, bestLine.currency)}</span></li>
                    {bestLine.components.map((c) => (
                      <li key={c.kind + c.label}>
                        <span>{c.kind === 'shipping' ? <Truck size={16} /> : c.kind === 'discount' ? <Percent size={16} /> : <ReceiptText size={16} />}{c.label}</span>
                        <span>{c.amount_minor === null ? <span className="unknown">未知</span> : money(c.amount_minor, bestLine.currency)}</span>
                      </li>
                    ))}
                    {bestLine.unknown.filter((u) => !bestLine.components.some((c) => c.kind === u.kind)).map((u) => (
                      <li key={u.kind}><span><ReceiptText size={16} />{u.kind === 'shipping' ? '運費' : '稅費'}</span><span className="unknown">未知</span></li>
                    ))}
                  </ul>
                  <div className="cost-total">
                    <b>{bestLine.is_complete ? '預估總成本' : '已知總成本'}</b>
                    <strong>{money(bestLine.known_total_minor, bestLine.currency)}{bestLine.is_complete ? '' : ' +'}</strong>
                  </div>
                  <p className="tiny muted" style={{ marginTop: 8 }}>
                    {bestLine.is_complete ? '已包含來源標示的運費與稅費，實際金額以結帳頁為準。' : `尚有未知費用：${bestLine.unknown.map((u) => u.reason).join('、')}。未知費用不以 0 計算。`}
                  </p>
                </>
              ) : <div className="empty small">暫無可試算的報價</div>}
            </section>
            <section className="panel box">
              <h2><PackageCheck size={20} aria-hidden="true" />配送與供貨資訊</h2>
              <ul className="cost-list">
                <li><span><BadgeCheck size={16} />供貨狀態</span><span>{best ? (best.availability === 'in_stock' ? `現貨（${best.merchant_name.replace('合成', '')}）` : best.availability) : '—'}</span></li>
                <li><span><Truck size={16} />配送</span><span>{best?.delivery_note ?? '—'}</span></li>
                <li><span><RotateCcw size={16} />退換貨</span><span className="small">依外部商城與當地法規</span></li>
                <li><span><ShieldCheck size={16} />原廠保固</span>{officialWarranty ? <span className="small">{officialWarranty}</span> : <span className="unknown small">來源未提供</span>}</li>
                <li><span><Clock size={16} />報價有效至</span><span className="small">{best ? when(best.valid_until) : '—'}</span></li>
              </ul>
            </section>
          </div>
        </div>

        <EvidenceSection evidence={data.evidence} />

        {/* ── review / pros-cons ── */}
        <div className="split" style={{ marginTop: 'var(--sp-5)' }} id="review">
          <div className="review-card">
            <Landscape variant="band" />
            <h2>編輯評測</h2>
            <p className="small">原創實測評測將在內容審核流程（撰寫 → 審核 → 發布）上線後提供。我們不會顯示未經實測或來源不明的分數與評論。</p>
            <div><span className="tag tag-gold">Content 模組・規劃中</span></div>
          </div>
          <div className="proscons" id="proscons">
            <div className="pros"><h3><ThumbsUp size={18} aria-hidden="true" />優點</h3><ul>{p.pros.map((x) => <li key={x}>{x}</li>)}</ul></div>
            <div className="cons"><h3><ThumbsDown size={18} aria-hidden="true" />缺點</h3>{p.cons.length ? <ul>{p.cons.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="small muted">來源未列出</p>}</div>
          </div>
        </div>

        <FaqBlock seo={seo} />

        {/* ── related ── */}
        <section className="section" id="related">
          <div className="section-head"><h2>相關推薦</h2><Link className="more" href={`/search?category=${p.category.slug}`}>更多{p.category.name} <ChevronRight size={16} /></Link></div>
          {related.length === 0 ? <div className="empty">此分類暫無其他商品。</div> : (
            <div className="pgrid pgrid-5">{related.map((r) => <ProductCard key={r.id} p={r} compact />)}</div>
          )}
        </section>
      </div>
    </>
  );
}
