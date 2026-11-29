import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';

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
export interface SiteSnapshot extends SiteDraft { version: number }
export interface SiteRow extends SiteDraft {
  id: string; slug: string; status: 'draft' | 'published' | 'suspended' | 'archived';
  published: SiteSnapshot | null; published_version: number; published_at: string | null; suspended_reason: string | null;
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

const COLS = `id, slug, status, title, tagline, about, theme, seo_description, published, published_version, published_at, suspended_reason`;
const draftOf = (r: SiteDraft): SiteDraft => ({ title: r.title, tagline: r.tagline, about: r.about, theme: r.theme, seo_description: r.seo_description });
const sameDraft = (a: SiteDraft, b: SiteDraft | null) => !!b && (Object.keys(a) as Array<keyof SiteDraft>).every((k) => a[k] === b[k]);

function toRow(r: Omit<SiteRow, 'has_unpublished_changes'>): SiteRow {
  return { ...r, published_at: r.published_at ? new Date(r.published_at).toISOString() : null, has_unpublished_changes: !sameDraft(draftOf(r), r.published) };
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
  const snapshot: SiteSnapshot = { ...draftOf(s), version };
  await q.query(`update sites set status = 'published', published = $2, published_version = $3, published_at = now(), updated_at = now() where id = $1`,
    [s.id, JSON.stringify(snapshot), version]);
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

// ── public (run inside withPublic) ──
export interface PublicSitePick {
  product_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string;
  editorial_note: string | null; featured: boolean;
  /** The creator's own link; null when the creator has no active link for this pick (then no buy button). */
  link_id: string | null;
  link_offer: { merchant_name: string; price_minor: string; currency: string; observed_at: string } | null;
}
export interface PublicSite {
  slug: string; tenant_slug: string; version: number; published_at: string; snapshot: SiteSnapshot;
  picks: PublicSitePick[];
  articles: Array<{ slug: string; title: string; excerpt: string; published_at: string; hero_art: string | null; hero_accent: string | null }>;
}

export async function getPublicSite(q: Queryable, slug: string, now = new Date()): Promise<PublicSite> {
  if (!SLUG.test(slug)) throw new ProblemError('not_found', 'site not found');
  const s = (await q.query<{ slug: string; tenant_id: string; tenant_slug: string; published: SiteSnapshot; published_version: number; published_at: string }>(
    `select s.slug, s.tenant_id, t.slug as tenant_slug, s.published, s.published_version, s.published_at
       from sites s join tenants t on t.id = s.tenant_id where s.slug = $1 and s.status = 'published'`, [slug])).rows[0];
  if (!s) throw new ProblemError('not_found', 'site not found');

  const raw = (await q.query<{ variant_id: string; link_id: string | null; offer_id: string | null; editorial_note: string | null; featured: boolean }>(
    `select variant_id, link_id, offer_id, editorial_note, featured from public_site_picks($1)`, [slug])).rows;
  const variantIds = raw.map((r) => r.variant_id);
  const meta = (await q.query<{ variant_id: string; product_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string }>(
    `select v.id as variant_id, p.id as product_id, p.name, v.label as variant_label, p.art, p.accent, c.name as category_name
       from product_variants v join products p on p.id = v.product_id join categories c on c.id = p.category_id
      where v.id = any($1::uuid[]) and p.status = 'published'`, [variantIds])).rows;
  const offerIds = raw.map((r) => r.offer_id).filter((x): x is string => !!x);
  const offers = (await q.query<{ id: string; merchant_name: string; price_minor: string; currency: string; observed_at: string; valid: boolean }>(
    `select id, merchant_name, price_minor::text as price_minor, currency, observed_at, valid_until > $2 as valid from offers where id = any($1::uuid[])`,
    [offerIds, now.toISOString()])).rows;

  const picks: PublicSitePick[] = [];
  for (const r of raw) {
    const m = meta.find((x) => x.variant_id === r.variant_id);
    if (!m) continue; // product unpublished
    const o = offers.find((x) => x.id === r.offer_id && x.valid);
    picks.push({
      product_id: m.product_id, name: m.name, variant_label: m.variant_label, art: m.art, accent: m.accent, category_name: m.category_name,
      editorial_note: r.editorial_note, featured: r.featured,
      link_id: o ? r.link_id : null, // an expired offer gets no buy button
      link_offer: o ? { merchant_name: o.merchant_name, price_minor: o.price_minor, currency: o.currency, observed_at: new Date(o.observed_at).toISOString() } : null,
    });
  }

  const articles = (await q.query<PublicSite['articles'][number]>(
    `select a.slug, v.title, v.excerpt, a.published_at, a.hero_art, a.hero_accent
       from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version
      where a.tenant_id = $1 and a.published_version is not null and a.status <> 'archived'
      order by a.published_at desc limit 12`, [s.tenant_id])).rows
    .map((a) => ({ ...a, published_at: new Date(a.published_at).toISOString() }));

  return { slug: s.slug, tenant_slug: s.tenant_slug, version: s.published_version, published_at: new Date(s.published_at).toISOString(), snapshot: s.published, picks, articles };
}

/** Published sites for the home page and the sitemap. */
export async function listPublicSites(q: Queryable): Promise<Array<{ slug: string; title: string; tagline: string; theme: SiteTheme; published_at: string }>> {
  return (await q.query<{ slug: string; title: string; tagline: string; theme: SiteTheme; published_at: string }>(
    `select slug, published->>'title' as title, published->>'tagline' as tagline, published->>'theme' as theme, published_at from sites
      where status = 'published' order by published_at desc limit 50`)).rows
    .map((r) => ({ ...r, published_at: new Date(r.published_at).toISOString() }));
}
