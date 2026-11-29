import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';
import { blocksOf, parseBlocks, type SiteBlock } from './blocks.ts';

export * from './blocks.ts';

/**
 * Creator Sites, first slice (SPEC §07): one public brand page per creator workspace at `/c/<slug>`.
 * Draft fields are edited in the workspace; `publishSite` snapshots them, and the public page reads only the
 * snapshot. Creator text is plain text (no HTML, links or scripts) and the theme is a fixed preset.
 */
export const SITE_THEMES = {
  forest: { label: '森林綠', accent: '#2F5D4A' },
  gold: { label: '暖金', accent: '#A9792B' },
  slate: { label: '山岩灰', accent: '#4A5A66' },
} as const;
export type SiteTheme = keyof typeof SITE_THEMES;

export const SITE_LIMITS = { title: 60, tagline: 140, about: 1200, seo_description: 160 } as const;
const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;
const RESERVED = new Set(['admin', 'api', 'dev', 'go', 'v1', 'new', 'edit', 'settings', 'snowrealm', 'official', 'support', 'help']);

export interface SiteDraft { title: string; tagline: string; about: string; theme: SiteTheme; seo_description: string }
export interface SiteSnapshot extends SiteDraft { version: number; blocks?: SiteBlock[] }
export interface SiteRow extends SiteDraft {
  id: string; slug: string; status: 'draft' | 'published' | 'suspended' | 'archived';
  published: SiteSnapshot | null; published_version: number; published_at: string | null; suspended_reason: string | null;
  blocks: SiteBlock[];
  /** The draft differs from what is live. */
  has_unpublished_changes: boolean;
}

/**
 * Plain text only: strips control and bidi characters, HTML tags and URLs, collapses blank lines.
 * Creators link to products through their own affiliate links, never through free text.
 */
export function cleanText(input: string, max: number, multiline = false): string {
  let s = String(input ?? '').normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\r\n?/g, '\n');
  s = multiline ? s.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (s.length > max) throw new ProblemError('bad_request', `最多 ${max} 字`);
  return s;
}

function cleanDraft(input: Partial<SiteDraft>): SiteDraft {
  const title = cleanText(input.title ?? '', SITE_LIMITS.title);
  if (!title) throw new ProblemError('bad_request', '請填寫站名');
  const theme = (input.theme ?? 'forest') as SiteTheme;
  if (!(theme in SITE_THEMES)) throw new ProblemError('bad_request', '不支援的主題');
  return {
    title, theme,
    tagline: cleanText(input.tagline ?? '', SITE_LIMITS.tagline),
    about: cleanText(input.about ?? '', SITE_LIMITS.about, true),
    seo_description: cleanText(input.seo_description ?? '', SITE_LIMITS.seo_description),
  };
}

const COLS = `id, slug, status, title, tagline, about, theme, seo_description, blocks, published, published_version, published_at, suspended_reason`;
const draftOf = (r: SiteDraft): SiteDraft => ({ title: r.title, tagline: r.tagline, about: r.about, theme: r.theme, seo_description: r.seo_description });
const sameDraft = (a: SiteDraft & { blocks: SiteBlock[] }, b: SiteSnapshot | null) => !!b
  && (Object.keys(draftOf(a)) as Array<keyof SiteDraft>).every((k) => a[k] === b[k])
  && JSON.stringify(a.blocks) === JSON.stringify(blocksOf(b));

function toRow(r: Omit<SiteRow, 'has_unpublished_changes'>): SiteRow {
  const blocks = blocksOf({ blocks: r.blocks });
  return { ...r, blocks, published_at: r.published_at ? new Date(r.published_at).toISOString() : null, has_unpublished_changes: !sameDraft({ ...draftOf(r), blocks }, r.published) };
}

// ── workspace (run inside withTenant; RLS scopes everything to the caller's tenant) ──
export async function getOwnSite(q: Queryable): Promise<SiteRow | null> {
  const r = (await q.query<Omit<SiteRow, 'has_unpublished_changes'>>(`select ${COLS} from sites where tenant_id = app_tenant_id()`)).rows[0];
  return r ? toRow(r) : null;
}

/** Creates the site on first save; the slug is fixed once created (links to it must not break). */
export async function saveSiteDraft(q: Queryable, ctx: { tenantId: string; userId: string }, input: Partial<SiteDraft> & { slug?: string }): Promise<SiteRow> {
  const d = cleanDraft(input);
  const existing = await getOwnSite(q);
  if (!existing) {
    const slug = String(input.slug ?? '').trim().toLowerCase();
    if (!SLUG.test(slug)) throw new ProblemError('bad_request', '網址代稱只能用小寫英文、數字與連字號（2–63 字）');
    if (RESERVED.has(slug)) throw new ProblemError('conflict', '這個網址代稱保留給系統使用');
    const taken = await q.query(`select 1 from sites where slug = $1`, [slug]); // RLS: only sees own + published; the unique index below is the real guard
    if (taken.rows.length) throw new ProblemError('conflict', '這個網址代稱已被使用');
    try {
      await q.query(`insert into sites (tenant_id, slug, title, tagline, about, theme, seo_description) values ($1,$2,$3,$4,$5,$6,$7)`,
        [ctx.tenantId, slug, d.title, d.tagline, d.about, d.theme, d.seo_description]);
    } catch (e) {
      if (/sites_slug_key|duplicate key/.test(String((e as Error).message))) throw new ProblemError('conflict', '這個網址代稱已被使用');
      throw e;
    }
  } else {
    if (existing.status === 'archived') throw new ProblemError('conflict', '站點已封存');
    await q.query(`update sites set title = $2, tagline = $3, about = $4, theme = $5, seo_description = $6, updated_at = now() where id = $1`,
      [existing.id, d.title, d.tagline, d.about, d.theme, d.seo_description]);
  }
  await audit(q, ctx, 'site.save_draft');
  return (await getOwnSite(q))!;
}

/** Publishes the current draft as a new version. A suspended site cannot be published by its owner. */
export async function publishSite(q: Queryable, ctx: { tenantId: string; userId: string }): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '尚未建立品牌站');
  if (s.status === 'suspended') throw new ProblemError('rule_violation', `站點已被平台暫停：${s.suspended_reason ?? ''}`);
  if (s.status === 'archived') throw new ProblemError('conflict', '站點已封存');
  if (s.status === 'published' && !s.has_unpublished_changes) return s;
  const version = s.published_version + 1;
  const snapshot: SiteSnapshot = { ...draftOf(s), blocks: s.blocks, version };
  await q.query(`update sites set status = 'published', published = $2, published_version = $3, published_at = now(), updated_at = now() where id = $1`,
    [s.id, JSON.stringify(snapshot), version]);
  await q.query(`insert into site_versions (site_id, tenant_id, version, snapshot, published_by) values ($1,$2,$3,$4,$5)`,
    [s.id, ctx.tenantId, version, JSON.stringify(snapshot), ctx.userId]);
  await audit(q, ctx, `site.publish@v${version}`);
  return (await getOwnSite(q))!;
}

/** Takes the public page down (back to draft). The snapshot is kept so it can be republished. */
export async function unpublishSite(q: Queryable, ctx: { tenantId: string; userId: string }): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '尚未建立品牌站');
  if (s.status !== 'published') throw new ProblemError('conflict', '站點目前沒有公開');
  await q.query(`update sites set status = 'draft', updated_at = now() where id = $1`, [s.id]);
  await audit(q, ctx, 'site.unpublish');
  return (await getOwnSite(q))!;
}

/**
 * Saves the home-page layout (draft). Block text is cleaned like any creator text; product blocks must point at a
 * published product. Nothing is public until `publishSite`.
 */
export async function saveSiteBlocks(q: Queryable, ctx: { tenantId: string; userId: string }, input: unknown): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '請先建立品牌站');
  if (s.status === 'archived') throw new ProblemError('conflict', '站點已封存');
  const blocks = parseBlocks(input).map((b): SiteBlock => {
    if (b.type === 'product') { const note = cleanText(b.note ?? '', 140); return note ? { ...b, note } : { type: 'product', product_id: b.product_id }; }
    if (b.type === 'about') { const t = cleanText(b.title ?? '', 40); return t ? { type: 'about', title: t } : { type: 'about' }; }
    const t = cleanText(b.title ?? '', 40);
    return { type: b.type, ...(t ? { title: t } : {}), ...(b.limit ? { limit: b.limit } : {}) };
  });
  const ids = blocks.filter((b) => b.type === 'product').map((b) => (b as { product_id: string }).product_id);
  if (ids.length) {
    const ok = (await q.query<{ id: string }>(`select id from products where id = any($1::uuid[]) and status = 'published'`, [ids])).rows.map((r) => r.id);
    if (ok.length !== ids.length) throw new ProblemError('bad_request', '找不到指定的商品，或商品尚未上架');
  }
  await q.query(`update sites set blocks = $2, updated_at = now() where id = $1`, [s.id, JSON.stringify(blocks)]);
  await audit(q, ctx, 'site.save_blocks');
  return (await getOwnSite(q))!;
}

export interface SiteVersion { version: number; published_at: string; title: string; block_count: number; live: boolean }

export async function listSiteVersions(q: Queryable): Promise<SiteVersion[]> {
  const s = await getOwnSite(q);
  if (!s) return [];
  return (await q.query<{ version: number; published_at: string; snapshot: SiteSnapshot }>(
    `select version, published_at, snapshot from site_versions where site_id = $1 order by version desc limit 20`, [s.id])).rows
    .map((r) => ({ version: r.version, published_at: new Date(r.published_at).toISOString(), title: r.snapshot.title,
      block_count: blocksOf(r.snapshot).length, live: s.status === 'published' && r.version === s.published_version }));
}

/** Copies an earlier published version into the draft (SPEC: 首頁版本還原). It goes live only when published again, as a new version. */
export async function restoreSiteVersion(q: Queryable, ctx: { tenantId: string; userId: string }, version: number): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '尚未建立品牌站');
  const v = (await q.query<{ snapshot: SiteSnapshot }>(`select snapshot from site_versions where site_id = $1 and version = $2`, [s.id, version])).rows[0];
  if (!v) throw new ProblemError('not_found', '找不到這個版本');
  const d = cleanDraft(v.snapshot);
  await q.query(`update sites set title = $2, tagline = $3, about = $4, theme = $5, seo_description = $6, blocks = $7, updated_at = now() where id = $1`,
    [s.id, d.title, d.tagline, d.about, d.theme, d.seo_description, JSON.stringify(blocksOf(v.snapshot))]);
  await audit(q, ctx, `site.restore_draft_from_v${version}`);
  return (await getOwnSite(q))!;
}

async function audit(q: Queryable, ctx: { tenantId: string; userId: string }, action: string) {
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,'sites/own','succeeded')`, [ctx.tenantId, ctx.userId, action]);
}

// ── platform governance (owner connection) ──
export async function suspendSite(db: Db, staffId: string, slug: string, reason: string): Promise<void> {
  const why = cleanText(reason, 300);
  if (why.length < 5) throw new ProblemError('bad_request', '請說明暫停原因');
  await db.transaction(async (tx) => {
    const r = (await tx.query<{ id: string; tenant_id: string }>(`update sites set status = 'suspended', suspended_reason = $2, updated_at = now() where slug = $1 and status <> 'archived' returning id, tenant_id`, [slug, why])).rows[0];
    if (!r) throw new ProblemError('not_found', 'site not found');
    await tx.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'site.suspend',$3,'succeeded')`, [r.tenant_id, staffId, `sites/${r.id}`]);
  });
}

export async function liftSuspension(db: Db, staffId: string, slug: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = (await tx.query<{ id: string; tenant_id: string }>(`update sites set status = 'draft', suspended_reason = null, updated_at = now() where slug = $1 and status = 'suspended' returning id, tenant_id`, [slug])).rows[0];
    if (!r) throw new ProblemError('not_found', 'suspended site not found');
    await tx.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'site.lift_suspension',$3,'succeeded')`, [r.tenant_id, staffId, `sites/${r.id}`]);
  });
}

export interface PlatformSiteRow { slug: string; tenant_name: string; tenant_status: string; status: SiteRow['status']; title: string;
  published_version: number; published_at: string | null; suspended_reason: string | null; updated_at: string }

/** Platform desk: every site, newest change first. Owner connection (platform governance), like the privacy desk. */
export async function listAllSites(db: Db): Promise<PlatformSiteRow[]> {
  return (await db.query<PlatformSiteRow>(
    `select s.slug, t.name as tenant_name, t.status as tenant_status, s.status, coalesce(s.published->>'title', s.title) as title,
            s.published_version, s.published_at, s.suspended_reason, s.updated_at
       from sites s join tenants t on t.id = s.tenant_id order by s.status = 'suspended' desc, s.updated_at desc limit 200`)).rows
    .map((r) => ({ ...r, published_at: r.published_at ? new Date(r.published_at).toISOString() : null, updated_at: new Date(r.updated_at).toISOString() }));
}

// ── public (run inside withPublic) ──
export interface PublicSitePick {
  product_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string;
  editorial_note: string | null; featured: boolean;
  /** The creator's own link; null when the creator has no active link for this pick (then no buy button). */
  link_id: string | null;
  link_offer: { merchant_name: string; price_minor: string; currency: string; observed_at: string } | null;
}
export interface PublicSiteProduct {
  product_id: string; name: string; art: string; accent: string; category_name: string; note: string | null;
  /** cheapest valid new offer, for orientation only */
  from_price: { price_minor: string; currency: string } | null;
  /** the creator's own link for this product, if they recommended it with one */
  link_id: string | null;
}
export interface PublicSite {
  slug: string; tenant_slug: string; version: number; published_at: string; snapshot: SiteSnapshot;
  blocks: SiteBlock[];
  picks: PublicSitePick[];
  articles: Array<{ slug: string; title: string; excerpt: string; published_at: string; hero_art: string | null; hero_accent: string | null }>;
  products: PublicSiteProduct[];
}

type RawPick = { variant_id: string; link_id: string | null; offer_id: string | null; editorial_note: string | null; featured: boolean };

async function assemble(q: Queryable, base: { slug: string; tenant_id: string; tenant_slug: string; version: number; published_at: string; snapshot: SiteSnapshot },
  raw: RawPick[], now: Date): Promise<PublicSite> {
  const blocks = blocksOf(base.snapshot);
  const variantIds = raw.map((r) => r.variant_id);
  const meta = (await q.query<{ variant_id: string; product_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string }>(
    `select v.id as variant_id, p.id as product_id, p.name, v.label as variant_label, p.art, p.accent, c.name as category_name
       from product_variants v join products p on p.id = v.product_id join categories c on c.id = p.category_id
      where v.id = any($1::uuid[]) and p.status = 'published'`, [variantIds])).rows;
  const offerIds = raw.map((r) => r.offer_id).filter((x): x is string => !!x);
  const offers = (await q.query<{ id: string; merchant_name: string; price_minor: string; currency: string; observed_at: string; valid: boolean }>(
    `select id, merchant_name, price_minor::text as price_minor, currency, observed_at, valid_until > $2 as valid from offers where id = any($1::uuid[])`,
    [offerIds, now.toISOString()])).rows;

  const allPicks: PublicSitePick[] = [];
  for (const r of raw) {
    const m = meta.find((x) => x.variant_id === r.variant_id);
    if (!m) continue; // product unpublished
    const o = offers.find((x) => x.id === r.offer_id && x.valid);
    allPicks.push({
      product_id: m.product_id, name: m.name, variant_label: m.variant_label, art: m.art, accent: m.accent, category_name: m.category_name,
      editorial_note: r.editorial_note, featured: r.featured,
      link_id: o ? r.link_id : null, // an expired offer gets no buy button
      link_offer: o ? { merchant_name: o.merchant_name, price_minor: o.price_minor, currency: o.currency, observed_at: new Date(o.observed_at).toISOString() } : null,
    });
  }
  const pickBlock = blocks.find((b) => b.type === 'picks') as { limit?: number } | undefined;
  const artBlock = blocks.find((b) => b.type === 'articles') as { limit?: number } | undefined;

  const articles = artBlock ? (await q.query<PublicSite['articles'][number]>(
    `select a.slug, v.title, v.excerpt, a.published_at, a.hero_art, a.hero_accent
       from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version
      where a.tenant_id = $1 and a.published_version is not null and a.status <> 'archived'
      order by a.published_at desc limit $2`, [base.tenant_id, artBlock.limit ?? 12])).rows
    .map((a) => ({ ...a, published_at: new Date(a.published_at).toISOString() })) : [];

  const productBlocks = blocks.filter((b): b is Extract<SiteBlock, { type: 'product' }> => b.type === 'product');
  const prodMeta = productBlocks.length ? (await q.query<{ id: string; name: string; art: string; accent: string; category_name: string; price_minor: string | null; currency: string | null }>(
    `select p.id, p.name, p.art, p.accent, c.name as category_name,
            (select o.price_minor::text from offers o join product_variants v on v.id = o.variant_id where v.product_id = p.id and o.valid_until > $2 order by o.price_minor limit 1) as price_minor,
            (select o.currency from offers o join product_variants v on v.id = o.variant_id where v.product_id = p.id and o.valid_until > $2 order by o.price_minor limit 1) as currency
       from products p join categories c on c.id = p.category_id where p.id = any($1::uuid[]) and p.status = 'published'`,
    [productBlocks.map((b) => b.product_id), now.toISOString()])).rows : [];
  const products: PublicSiteProduct[] = productBlocks.flatMap((b) => {
    const m = prodMeta.find((x) => x.id === b.product_id);
    if (!m) return [];
    const own = allPicks.find((p) => p.product_id === b.product_id && p.link_id);
    return [{ product_id: m.id, name: m.name, art: m.art, accent: m.accent, category_name: m.category_name, note: b.note ?? null,
      from_price: m.price_minor && m.currency ? { price_minor: m.price_minor, currency: m.currency } : null, link_id: own?.link_id ?? null }];
  });

  return { slug: base.slug, tenant_slug: base.tenant_slug, version: base.version, published_at: base.published_at, snapshot: base.snapshot,
    blocks, picks: pickBlock ? allPicks.slice(0, pickBlock.limit ?? 48) : [], articles, products };
}

export async function getPublicSite(q: Queryable, slug: string, now = new Date()): Promise<PublicSite> {
  if (!SLUG.test(slug)) throw new ProblemError('not_found', 'site not found');
  const s = (await q.query<{ slug: string; tenant_id: string; tenant_slug: string; published: SiteSnapshot; published_version: number; published_at: string }>(
    `select s.slug, s.tenant_id, t.slug as tenant_slug, s.published, s.published_version, s.published_at
       from sites s join tenants t on t.id = s.tenant_id where s.slug = $1 and s.status = 'published'`, [slug])).rows[0];
  if (!s) throw new ProblemError('not_found', 'site not found');
  const raw = (await q.query<RawPick>(`select variant_id, link_id, offer_id, editorial_note, featured from public_site_picks($1)`, [slug])).rows;
  return assemble(q, { slug: s.slug, tenant_id: s.tenant_id, tenant_slug: s.tenant_slug, version: s.published_version,
    published_at: new Date(s.published_at).toISOString(), snapshot: s.published }, raw, now);
}

/**
 * The draft as it would look if published now (run inside withTenant). Uses the same picks rule as the public
 * function — reviewed/featured recommendations with the creator's own active link — read through tenant RLS.
 */
export async function getSitePreview(q: Queryable, now = new Date()): Promise<PublicSite | null> {
  const s = await getOwnSite(q);
  if (!s) return null;
  const tenant = (await q.query<{ id: string; slug: string }>(`select id, slug from tenants where id = app_tenant_id()`)).rows[0]!;
  const raw = (await q.query<RawPick>(
    `select r.variant_id, l.id as link_id, l.offer_id, r.editorial_note, r.status = 'featured' as featured
       from tenant_recommendations r left join affiliate_links l on l.id = r.link_id and l.tenant_id = r.tenant_id and l.status = 'active'
      where r.tenant_id = app_tenant_id() and r.status in ('reviewed','featured')
      order by r.status = 'featured' desc, r.updated_at desc, r.variant_id limit 48`)).rows;
  return assemble(q, { slug: s.slug, tenant_id: tenant.id, tenant_slug: tenant.slug, version: s.published_version + 1, published_at: now.toISOString(),
    snapshot: { ...draftOf(s), blocks: s.blocks, version: s.published_version + 1 } }, raw, now);
}

/** Published sites for the home page and the sitemap. */
export async function listPublicSites(q: Queryable): Promise<Array<{ slug: string; title: string; tagline: string; theme: SiteTheme; published_at: string }>> {
  return (await q.query<{ slug: string; title: string; tagline: string; theme: SiteTheme; published_at: string }>(
    `select slug, published->>'title' as title, published->>'tagline' as tagline, published->>'theme' as theme, published_at from sites
      where status = 'published' order by published_at desc limit 50`)).rows
    .map((r) => ({ ...r, published_at: new Date(r.published_at).toISOString() }));
}
