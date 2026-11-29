import { createHash, randomBytes } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Queryable, TenantContext } from '@sr/db';
import { publicBlocks, type PublicBlock, type SourceRef } from './blocks.ts';

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;
const need = (ctx: Ctx, p: string) => { if (!ctx.permissions.has(p)) throw new ProblemError('forbidden', `missing permission ${p}`); };

// ── series ────────────────────────────────────────────────────────────────
export interface Series { id: string; slug: string; title: string; description: string; article_count: number }

export async function createSeries(q: Queryable, ctx: Ctx, input: { slug: string; title: string; description?: string }): Promise<{ id: string }> {
  need(ctx, 'content:edit');
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(input.slug)) throw new ProblemError('bad_request', 'series slug must be lowercase letters, digits and dashes');
  const title = input.title.trim();
  if (title.length < 2 || title.length > 80) throw new ProblemError('bad_request', 'series title must be 2–80 characters');
  const dup = await q.query(`select 1 from article_series where slug = $1 and tenant_id = app_tenant_id()`, [input.slug]);
  if (dup.rows.length) throw new ProblemError('conflict', 'series slug already used');
  const r = await q.query<{ id: string }>(
    `insert into article_series (tenant_id, slug, title, description) values ($1,$2,$3,$4) returning id`,
    [ctx.tenantId, input.slug, title, (input.description ?? '').trim().slice(0, 300)]);
  return { id: r.rows[0]!.id };
}

export async function listSeries(q: Queryable): Promise<Series[]> {
  return (await q.query<Series>(
    `select s.id, s.slug, s.title, s.description, (select count(*)::int from articles a where a.series_id = s.id) as article_count
       from article_series s where s.tenant_id = app_tenant_id() order by s.created_at`)).rows;
}

/** Series membership is article metadata (not versioned content), so it doesn't reset approval. */
export async function setArticleSeries(q: Queryable, ctx: Ctx, articleId: string, seriesId: string | null, order: number | null) {
  need(ctx, 'content:edit');
  if (seriesId) {
    const s = await q.query(`select 1 from article_series where id = $1 and tenant_id = app_tenant_id()`, [seriesId]);
    if (!s.rows.length) throw new ProblemError('not_found', 'series not found');
    if (!order || order < 1 || order > 999) throw new ProblemError('bad_request', 'series order must be 1–999');
  }
  const r = await q.query(`update articles set series_id = $2, series_order = $3, updated_at = now() where id = $1 and tenant_id = app_tenant_id() returning id`,
    [articleId, seriesId, seriesId ? order : null]);
  if (!r.rows.length) throw new ProblemError('not_found', 'article not found');
}

export interface SeriesNav {
  series: { slug: string; title: string; description: string };
  items: Array<{ slug: string; title: string; order: number; current: boolean }>;
  prev: { slug: string; title: string } | null;
  next: { slug: string; title: string } | null;
  position: number; total: number;
}

/** Public series navigation for an article: only published parts are listed. */
export async function seriesNavigation(q: Queryable, articleId: string): Promise<SeriesNav | null> {
  const s = (await q.query<{ series_id: string | null; slug: string; title: string; description: string }>(
    `select a.series_id, s.slug, s.title, s.description from articles a join article_series s on s.id = a.series_id where a.id = $1`, [articleId])).rows[0];
  if (!s?.series_id) return null;
  const items = (await q.query<{ id: string; slug: string; title: string; order: number }>(
    `select a.id, a.slug, v.title, a.series_order as order
       from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version
      where a.series_id = $1 and a.published_version is not null and a.status <> 'archived'
      order by a.series_order, a.published_at`, [s.series_id])).rows;
  const idx = items.findIndex((i) => i.id === articleId);
  if (idx < 0) return null;
  return {
    series: { slug: s.slug, title: s.title, description: s.description },
    items: items.map((i) => ({ slug: i.slug, title: i.title, order: i.order, current: i.id === articleId })),
    prev: idx > 0 ? { slug: items[idx - 1]!.slug, title: items[idx - 1]!.title } : null,
    next: idx < items.length - 1 ? { slug: items[idx + 1]!.slug, title: items[idx + 1]!.title } : null,
    position: idx + 1, total: items.length,
  };
}

// ── search ────────────────────────────────────────────────────────────────
export interface ArticleHit { id: string; slug: string; tenant_slug: string; tenant_name: string; tenant_kind: string; title: string; excerpt: string;
  published_at: string; hero_art: string; hero_accent: string; category_name: string | null; snippet: string; score: number }

/**
 * Public article search over published versions (official journal scope: official tenant + featured).
 * Substring match on a trigger-maintained lowercase text column — works for Chinese without a tokenizer.
 * Ranking: title > excerpt > body, then recency.
 */
export async function searchArticles(q: Queryable, opts: { query: string; officialSlug: string; limit?: number }): Promise<ArticleHit[]> {
  const term = opts.query.trim().toLowerCase().slice(0, 60);
  if (term.length < 1) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const rows = (await q.query<Omit<ArticleHit, 'snippet'> & { search_text: string }>(
    `select a.id, a.slug, t.slug as tenant_slug, t.name as tenant_name, t.kind as tenant_kind, v.title, v.excerpt, a.published_at,
            a.hero_art, a.hero_accent, c.name as category_name, v.search_text,
            (case when lower(v.title) like $1 then 3 else 0 end + case when lower(v.excerpt) like $1 then 2 else 0 end + 1) as score
       from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version
       join tenants t on t.id = a.tenant_id left join categories c on c.id = a.category_id
       left join official_features f on f.article_id = a.id
      where a.published_version is not null and a.status <> 'archived' and a.channel = 'journal' and (t.slug = $2 or f.status = 'featured')
        and v.search_text like $1
      order by score desc, a.published_at desc limit $3`, [like, opts.officialSlug, Math.min(opts.limit ?? 20, 50)])).rows;
  return rows.map(({ search_text, ...r }) => {
    const at = search_text.indexOf(term);
    const start = Math.max(0, at - 30);
    const snippet = at < 0 ? r.excerpt : `${start > 0 ? '…' : ''}${search_text.slice(start, at + term.length + 50)}…`;
    return { ...r, snippet };
  });
}

// ── preview links ─────────────────────────────────────────────────────────
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Random, expiring, revocable preview link. Only the hash is stored; the raw token is returned once. */
export async function createPreviewLink(q: Queryable, ctx: Ctx, articleId: string, hours = 48): Promise<{ token: string; expires_at: string }> {
  need(ctx, 'content:edit');
  const a = await q.query(`select 1 from articles where id = $1 and tenant_id = app_tenant_id()`, [articleId]);
  if (!a.rows.length) throw new ProblemError('not_found', 'article not found');
  const h = Math.min(Math.max(1, Math.trunc(hours)), 24 * 14);
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + h * 3_600_000).toISOString();
  await q.query(`insert into article_preview_tokens (tenant_id, article_id, token_hash, expires_at, created_by) values ($1,$2,$3,$4,$5)`,
    [ctx.tenantId, articleId, hashToken(token), expires, ctx.userId]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'article.preview_link',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `articles/${articleId}`]);
  return { token, expires_at: expires };
}

export async function revokePreviewLinks(q: Queryable, ctx: Ctx, articleId: string): Promise<number> {
  need(ctx, 'content:edit');
  const r = await q.query(`update article_preview_tokens set revoked_at = now() where article_id = $1 and tenant_id = app_tenant_id() and revoked_at is null returning id`, [articleId]);
  return r.rows.length;
}

export async function activePreviewLinks(q: Queryable, articleId: string): Promise<number> {
  return (await q.query<{ n: number }>(`select count(*)::int as n from article_preview_tokens where article_id = $1 and revoked_at is null and expires_at > now()`, [articleId])).rows[0]?.n ?? 0;
}

export interface PreviewArticle { article_id: string; tenant_slug: string; tenant_name: string; tenant_kind: string; slug: string; status: string; version: number;
  title: string; excerpt: string; blocks: PublicBlock[]; source_refs: SourceRef[]; hero_art: string; hero_accent: string; expires_at: string }

export async function getPreview(q: Queryable, token: string): Promise<PreviewArticle | null> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const a = (await q.query<PreviewArticle>(`select * from preview_article($1)`, [hashToken(token)])).rows[0];
  return a ? { ...a, blocks: publicBlocks(a.blocks as never) } : null; // a preview link is shareable: no quiz answers
}
