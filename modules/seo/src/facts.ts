import { formatMinor, ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';
import type { ResourceType } from './fields.ts';

/**
 * Source facts for a page — the ONLY material an AI drafter may use. Everything here comes from our
 * own catalog / content tables (with their source labels), so drafts can be fact-checked against it.
 */
export interface SourceFacts {
  type: ResourceType;
  key: string;
  path: string;
  name: string;
  context: Record<string, unknown>;
  /** human-readable facts with sources; numbers in drafts must come from here */
  facts: Array<{ text: string; source: string }>;
  observed_at: string | null;
}

const TAG_LABEL: Record<string, string> = {
  editor_pick: '編輯推薦', value: '高 CP 值', new: '新品', lightweight: '輕薄', student: '學生', creator: '創作者', business: '商務',
};
const dateTW = (iso: string) => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

export async function buildSourceFacts(q: Queryable, type: ResourceType, key: string, market = 'TW'): Promise<SourceFacts> {
  if (type === 'product') {
    const p = (await q.query<{ name: string; brand: string; category: string; category_slug: string; summary: string | null; pros: string[]; cons: string[]; tags: string[] }>(
      `select p.name, b.name as brand, c.name as category, c.slug as category_slug, p.summary, p.pros, p.cons, p.tags
         from products p join brands b on b.id = p.brand_id join categories c on c.id = p.category_id
        where p.id = $1 and p.status = 'published'`, [key])).rows[0];
    if (!p) throw new ProblemError('not_found', 'product not found');
    const specs = (await q.query<{ label: string; unit: string | null; value: unknown; source: string }>(
      `select d.label, d.canonical_unit as unit, ps.value_json as value, s.provider as source
         from product_specs ps join spec_definitions d on d.id = ps.spec_id join product_sources s on s.id = ps.source_id
        where ps.variant_id = (select id from product_variants where product_id = $1 order by sku limit 1) order by d.sort`, [key])).rows;
    const missing = (await q.query<{ label: string }>(
      `select d.label from spec_definitions d join products p on p.category_id = d.category_id
        where p.id = $1 and not exists (select 1 from product_specs ps where ps.spec_id = d.id
          and ps.variant_id = (select id from product_variants where product_id = $1 order by sku limit 1)) order by d.sort`, [key])).rows.map((r) => r.label);
    const offers = (await q.query<{ merchant_name: string; price_minor: string; currency: string; observed_at: string; delivery_note: string | null }>(
      `select o.merchant_name, o.price_minor::text as price_minor, o.currency, o.observed_at, o.delivery_note
         from offers o join product_variants v on v.id = o.variant_id
        where v.product_id = $1 and o.market_id = $2 and o.valid_until > now() order by o.price_minor`, [key, market])).rows;
    const facts: SourceFacts['facts'] = specs.map((s) => ({ text: `${s.label}：${String(s.value)}${s.unit ? ` ${s.unit}` : ''}`, source: s.source }));
    if (offers.length) {
      const lo = offers[0]!, hi = offers[offers.length - 1]!;
      facts.push({ text: `${offers.length} 個通路有有效報價，最低 ${formatMinor(lo.price_minor, lo.currency)}（${lo.merchant_name}）`, source: `本站報價觀測 ${dateTW(lo.observed_at)}` });
      if (offers.length > 1) facts.push({ text: `價格區間 ${formatMinor(lo.price_minor, lo.currency)}–${formatMinor(hi.price_minor, hi.currency)}`, source: `本站報價觀測 ${dateTW(lo.observed_at)}` });
    }
    return {
      type, key, path: `/products/${key}`, name: p.name, observed_at: offers[0]?.observed_at ?? null, facts,
      context: {
        brand: p.brand, category: p.category, category_slug: p.category_slug, summary: p.summary, pros: p.pros, cons: p.cons,
        tags: p.tags.map((t) => TAG_LABEL[t] ?? t), missing_specs: missing,
        offers: offers.map((o) => ({ merchant: o.merchant_name, price: formatMinor(o.price_minor, o.currency), delivery: o.delivery_note })),
      },
    };
  }

  if (type === 'category') {
    const c = (await q.query<{ name: string }>(`select name from categories where slug = $1`, [key])).rows[0];
    if (!c) throw new ProblemError('not_found', 'category not found');
    const rows = (await q.query<{ name: string; brand: string; best: string | null; currency: string | null; observed_at: string | null }>(
      `select p.name, b.name as brand,
              (select min(o.price_minor)::text from offers o join product_variants v on v.id = o.variant_id where v.product_id = p.id and o.market_id = $2 and o.valid_until > now()) as best,
              (select min(o.currency) from offers o join product_variants v on v.id = o.variant_id where v.product_id = p.id and o.market_id = $2 and o.valid_until > now()) as currency,
              (select max(o.observed_at) from offers o join product_variants v on v.id = o.variant_id where v.product_id = p.id and o.market_id = $2) as observed_at
         from products p join categories c on c.id = p.category_id join brands b on b.id = p.brand_id
        where c.slug = $1 and p.status = 'published' order by p.name`, [key, market])).rows;
    const priced = rows.filter((r) => r.best).sort((a, b) => (BigInt(a.best!) < BigInt(b.best!) ? -1 : 1));
    const facts: SourceFacts['facts'] = [{ text: `本站收錄 ${rows.length} 款${c.name}`, source: '本站商品目錄' }];
    if (priced.length) {
      const lo = priced[0]!, hi = priced[priced.length - 1]!;
      facts.push({ text: `最低有效報價 ${formatMinor(lo.best!, lo.currency!)} 起（${lo.name}），最高 ${formatMinor(hi.best!, hi.currency!)} 起（${hi.name}）`, source: `本站報價觀測 ${lo.observed_at ? dateTW(lo.observed_at) : ''}`.trim() });
    }
    const brands = [...new Set(rows.map((r) => r.brand))];
    facts.push({ text: `品牌：${brands.join('、')}`, source: '本站商品目錄' });
    return { type, key, path: `/search?category=${key}`, name: c.name, observed_at: priced[0]?.observed_at ?? null, facts,
      context: { products: rows.map((r) => r.name), brands } };
  }

  if (type === 'article') {
    const a = (await q.query<{ title: string; excerpt: string; blocks: Array<{ type: string; text?: string; items?: string[] }>; slug: string; tenant_slug: string; published_at: string | null }>(
      `select v.title, v.excerpt, v.blocks, a.slug, t.slug as tenant_slug, a.published_at
         from articles a join article_versions v on v.article_id = a.id and v.version = coalesce(a.published_version, a.current_version)
         join tenants t on t.id = a.tenant_id where a.id = $1`, [key])).rows[0];
    if (!a) throw new ProblemError('not_found', 'article not found');
    const headings = a.blocks.filter((b) => b.type === 'h2').map((b) => b.text!);
    const paras = a.blocks.filter((b) => b.type === 'p').map((b) => b.text!);
    return { type, key, path: `/journal/${a.tenant_slug}/${a.slug}`, name: a.title, observed_at: a.published_at,
      facts: headings.map((h) => ({ text: h, source: '本文小標' })),
      context: { excerpt: a.excerpt, headings, first_paragraph: paras[0] ?? '', sections: a.blocks } };
  }

  const counts = (await q.query<{ products: number; categories: number; articles: number }>(
    `select (select count(*)::int from products where status = 'published') as products,
            (select count(*)::int from categories) as categories,
            (select count(*)::int from articles where published_version is not null and status <> 'archived') as articles`)).rows[0]!;
  return {
    type, key, path: type === 'home' ? '/' : '/journal', name: type === 'home' ? 'SnowRealm Commerce 首頁' : '選購指南',
    observed_at: null,
    facts: [
      { text: `收錄 ${counts.products} 項商品、${counts.categories} 個分類`, source: '本站商品目錄' },
      { text: `${counts.articles} 篇已發布的選購指南`, source: '本站內容' },
      { text: '跨平台比價、規格比較、總成本試算；未知費用不當成零', source: '本站功能說明' },
      { text: '推薦排序不依佣金高低調整', source: '本站聯盟揭露' },
    ],
    context: { counts },
  };
}
