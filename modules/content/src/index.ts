import { randomUUID } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Db, Queryable, TenantContext } from '@sr/db';
import { Blocks, contentHash, publicBlocks, SourceRef, type Block, type PublicBlock } from './blocks.ts';

export * from './blocks.ts';
export * from './blog.ts';
export * from './comments.ts';

export type ArticleStatus = 'draft' | 'review' | 'approved' | 'scheduled' | 'published' | 'archived';
export type Action = 'submit' | 'reject' | 'approve' | 'publish' | 'schedule' | 'unschedule' | 'archive';

/** SPEC §07 state machine: draft → review → approved → scheduled → published → archived. */
const TRANSITIONS: Record<Action, { from: ArticleStatus[]; to: ArticleStatus; permission: string }> = {
  submit: { from: ['draft'], to: 'review', permission: 'content:edit' },
  reject: { from: ['review'], to: 'draft', permission: 'content:publish' },
  approve: { from: ['review'], to: 'approved', permission: 'content:publish' },
  publish: { from: ['approved'], to: 'published', permission: 'content:publish' },
  schedule: { from: ['approved'], to: 'scheduled', permission: 'content:publish' },
  unschedule: { from: ['scheduled'], to: 'approved', permission: 'content:publish' },
  archive: { from: ['published'], to: 'archived', permission: 'content:publish' },
};

export function allowedActions(status: ArticleStatus, permissions: ReadonlySet<string>): Action[] {
  return (Object.keys(TRANSITIONS) as Action[]).filter((a) => TRANSITIONS[a].from.includes(status) && permissions.has(TRANSITIONS[a].permission));
}

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;

function need(ctx: Ctx, perm: string) {
  if (!ctx.permissions.has(perm)) throw new ProblemError('forbidden', `missing permission ${perm}`);
}

export interface DraftInput {
  slug: string; title: string; excerpt: string; blocks: unknown; source_refs?: unknown;
  category_slug?: string | null; hero_art?: string; hero_accent?: string;
}

function validate(input: Pick<DraftInput, 'title' | 'excerpt' | 'blocks' | 'source_refs'>) {
  const blocks = Blocks.safeParse(input.blocks);
  if (!blocks.success) throw new ProblemError('bad_request', 'invalid article blocks', blocks.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const refs = SourceRef.array().max(30).safeParse(input.source_refs ?? []);
  if (!refs.success) throw new ProblemError('bad_request', 'invalid source refs');
  const title = input.title.trim();
  if (title.length < 2 || title.length > 120) throw new ProblemError('bad_request', 'title must be 2–120 characters');
  const excerpt = input.excerpt.trim().slice(0, 300);
  return { title, excerpt, blocks: blocks.data, source_refs: refs.data };
}

async function assertProductsExist(q: Queryable, blocks: Block[]) {
  const ids = [...new Set(blocks.flatMap((b) => (b.type === 'product' ? [b.product_id] : [])))];
  if (!ids.length) return;
  const { rows } = await q.query<{ id: string }>(`select id from products where id = any($1::uuid[]) and status = 'published'`, [ids]);
  const missing = ids.filter((i) => !rows.some((r) => r.id === i));
  if (missing.length) throw new ProblemError('rule_violation', `unknown or unpublished products: ${missing.join(', ')}`);
}

async function audit(q: Queryable, ctx: Ctx, action: string, articleId: string) {
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`,
    [ctx.tenantId, ctx.userId, action, `articles/${articleId}`]);
}

/** Create a new article (version 1, draft). Runs on a tenant-scoped connection. */
export async function createArticle(q: Queryable, ctx: Ctx, input: DraftInput): Promise<{ id: string; version: number }> {
  need(ctx, 'content:edit');
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(input.slug)) throw new ProblemError('bad_request', 'slug must be lowercase letters, digits and dashes');
  const v = validate(input);
  await assertProductsExist(q, v.blocks);
  const dup = await q.query(`select 1 from articles where slug = $1 and locale = 'zh-TW'`, [input.slug]);
  if (dup.rows.length) throw new ProblemError('conflict', 'slug already used in this workspace');
  const cat = input.category_slug
    ? (await q.query<{ id: string }>(`select id from categories where slug = $1`, [input.category_slug])).rows[0]?.id ?? null
    : null;
  const id = randomUUID();
  await q.query(
    `insert into articles (id, tenant_id, slug, author_user_id, category_id, hero_art, hero_accent) values ($1,$2,$3,$4,$5,$6,$7)`,
    [id, ctx.tenantId, input.slug, ctx.userId, cat, input.hero_art ?? 'box', /^#[0-9a-f]{6}$/i.test(input.hero_accent ?? '') ? input.hero_accent : '#62756B']);
  await q.query(
    `insert into article_versions (tenant_id, article_id, version, title, excerpt, blocks, source_refs, content_hash, created_by)
     values ($1,$2,1,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, id, v.title, v.excerpt, JSON.stringify(v.blocks), JSON.stringify(v.source_refs), contentHash(v), ctx.userId]);
  await audit(q, ctx, 'article.create', id);
  return { id, version: 1 };
}

/**
 * Save a new version. Optimistic concurrency via base_version (409 on mismatch).
 * Any pending review/approval/schedule is invalidated — approval is bound to exact content.
 * A published article stays public at its published_version until the new version is published.
 */
export async function saveVersion(q: Queryable, ctx: Ctx, articleId: string, input: Omit<DraftInput, 'slug'> & { base_version: number }) {
  need(ctx, 'content:edit');
  const a = (await q.query<{ status: ArticleStatus; current_version: number }>(
    `select status, current_version from articles where id = $1 for update`, [articleId])).rows[0];
  if (!a) throw new ProblemError('not_found', 'article not found');
  if (a.status === 'archived') throw new ProblemError('rule_violation', 'archived articles cannot be edited');
  if (a.current_version !== input.base_version) throw new ProblemError('conflict', `article changed (current version ${a.current_version})`);
  const v = validate(input);
  await assertProductsExist(q, v.blocks);
  const next = a.current_version + 1;
  await q.query(
    `insert into article_versions (tenant_id, article_id, version, title, excerpt, blocks, source_refs, content_hash, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.tenantId, articleId, next, v.title, v.excerpt, JSON.stringify(v.blocks), JSON.stringify(v.source_refs), contentHash(v), ctx.userId]);
  await q.query(
    `update articles set current_version = $2, status = 'draft', approved_version = null, approved_hash = null, approved_by = null,
            scheduled_at = null, updated_at = now() where id = $1`, [articleId, next]);
  await audit(q, ctx, 'article.save', articleId);
  return { id: articleId, version: next };
}

export async function transition(
  q: Queryable, ctx: Ctx, articleId: string, action: Action, opts: { version: number; scheduled_at?: string; now?: Date },
): Promise<{ status: ArticleStatus }> {
  const t = TRANSITIONS[action];
  if (!t) throw new ProblemError('bad_request', `unknown action ${action}`);
  need(ctx, t.permission);
  const a = (await q.query<{ status: ArticleStatus; current_version: number; approved_version: number | null; approved_hash: string | null }>(
    `select status, current_version, approved_version, approved_hash from articles where id = $1 for update`, [articleId])).rows[0];
  if (!a) throw new ProblemError('not_found', 'article not found');
  if (!t.from.includes(a.status)) throw new ProblemError('rule_violation', `cannot ${action} an article that is ${a.status}`);
  if (opts.version !== a.current_version) throw new ProblemError('conflict', `article changed (current version ${a.current_version})`);
  const hash = (await q.query<{ content_hash: string }>(
    `select content_hash from article_versions where article_id = $1 and version = $2`, [articleId, a.current_version])).rows[0]!.content_hash;
  const now = opts.now ?? new Date();

  switch (action) {
    case 'approve':
      await q.query(`update articles set status = 'approved', approved_version = current_version, approved_hash = $2, approved_by = $3, updated_at = now() where id = $1`,
        [articleId, hash, ctx.userId]);
      break;
    case 'publish':
      if (a.approved_hash !== hash || a.approved_version !== a.current_version) throw new ProblemError('conflict', 'content differs from the approved version');
      await publishNow(q, ctx.tenantId, articleId, a.current_version, now);
      break;
    case 'schedule': {
      const at = opts.scheduled_at ? new Date(opts.scheduled_at) : null;
      if (!at || Number.isNaN(at.getTime())) throw new ProblemError('bad_request', 'scheduled_at must be an ISO timestamp with timezone');
      if (at.getTime() <= now.getTime()) throw new ProblemError('rule_violation', 'scheduled time must be in the future');
      await q.query(`update articles set status = 'scheduled', scheduled_at = $2, updated_at = now() where id = $1`, [articleId, at.toISOString()]);
      break;
    }
    case 'unschedule':
      await q.query(`update articles set status = 'approved', scheduled_at = null, updated_at = now() where id = $1`, [articleId]);
      break;
    case 'reject':
      await q.query(`update articles set status = 'draft', updated_at = now() where id = $1`, [articleId]);
      break;
    default:
      await q.query(`update articles set status = $2, updated_at = now() where id = $1`, [articleId, t.to]);
  }
  await audit(q, ctx, `article.${action}`, articleId);
  if (action === 'approve' || action === 'reject') {
    await q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'content.review_decided.v1',$4,$5)`,
      [randomUUID(), ctx.tenantId, articleId, a.current_version, JSON.stringify({ article_id: articleId, decision: action, revision: a.current_version })]);
  }
  return { status: t.to };
}

async function publishNow(q: Queryable, tenantId: string, articleId: string, version: number, now: Date, scheduled = false) {
  await q.query(
    `update articles set status = 'published', published_version = $2, published_at = coalesce(published_at, $3), scheduled_at = null, updated_at = now()
      where id = $1`, [articleId, version, now.toISOString()]);
  await q.query(
    `insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'content.published.v1',$4,$5)`,
    [randomUUID(), tenantId, articleId, version, JSON.stringify({ article_id: articleId, revision: version, scheduled })]);
}

/**
 * Worker: publish scheduled articles whose time has come. Runs on the worker (owner) connection
 * because it spans tenants. Suspended tenants are skipped (AC-04: 停權後停止排程).
 */
export async function runScheduledPublishing(db: Db, now = new Date()): Promise<string[]> {
  return db.transaction(async (q) => {
    const due = (await q.query<{ id: string; tenant_id: string; current_version: number; approved_hash: string | null; content_hash: string }>(
      `select a.id, a.tenant_id, a.current_version, a.approved_hash, v.content_hash
         from articles a join tenants t on t.id = a.tenant_id
         join article_versions v on v.article_id = a.id and v.version = a.current_version
        where a.status = 'scheduled' and a.scheduled_at <= $1 and t.status = 'active'
        for update of a`, [now.toISOString()])).rows;
    const done: string[] = [];
    for (const d of due) {
      if (d.approved_hash !== d.content_hash) continue; // never publish unapproved content
      await publishNow(q, d.tenant_id, d.id, d.current_version, now, true);
      done.push(d.id);
    }
    return done;
  });
}

// ── tenant reads (admin) ────────────────────────────────────────────────
export interface ArticleRow {
  id: string; slug: string; status: ArticleStatus; current_version: number; published_version: number | null;
  scheduled_at: string | null; published_at: string | null; updated_at: string; title: string; excerpt: string;
  feature_status: string | null;
}

export async function listTenantArticles(q: Queryable): Promise<ArticleRow[]> {
  return (await q.query<ArticleRow>(
    `select a.id, a.slug, a.status, a.current_version, a.published_version, a.scheduled_at, a.published_at, a.updated_at,
            v.title, v.excerpt, f.status as feature_status
       from articles a join article_versions v on v.article_id = a.id and v.version = a.current_version
       left join official_features f on f.article_id = a.id
      where a.tenant_id = app_tenant_id()
      order by a.updated_at desc`)).rows;
}

export async function getArticleForEdit(q: Queryable, id: string) {
  const r = (await q.query<ArticleRow & { blocks: Block[]; source_refs: SourceRef[]; category_slug: string | null; hero_art: string; hero_accent: string;
    series_id: string | null; series_order: number | null }>(
    `select a.id, a.slug, a.status, a.current_version, a.published_version, a.scheduled_at, a.published_at, a.updated_at,
            v.title, v.excerpt, v.blocks, v.source_refs, c.slug as category_slug, a.hero_art, a.hero_accent, null as feature_status,
            a.series_id, a.series_order
       from articles a join article_versions v on v.article_id = a.id and v.version = a.current_version
       left join categories c on c.id = a.category_id
      where a.id = $1 and a.tenant_id = app_tenant_id()`, [id])).rows[0];
  if (!r) throw new ProblemError('not_found', 'article not found');
  return r;
}

// ── public reads (anonymous; RLS only exposes published versions of active tenants) ──
export interface PublicArticle {
  id: string; slug: string; title: string; excerpt: string; published_at: string; updated_at: string;
  tenant_slug: string; tenant_name: string; tenant_kind: string; author: string;
  category_slug: string | null; category_name: string | null; hero_art: string; hero_accent: string;
  featured: boolean; version: number;
}

const PUBLIC_SELECT = `
  select a.id, a.slug, v.title, v.excerpt, a.published_at, v.created_at as updated_at, t.slug as tenant_slug, t.name as tenant_name, t.kind as tenant_kind,
         u.display_name as author, c.slug as category_slug, c.name as category_name, a.hero_art, a.hero_accent,
         coalesce(f.status = 'featured', false) as featured, a.published_version as version
    from articles a
    join article_versions v on v.article_id = a.id and v.version = a.published_version
    join tenants t on t.id = a.tenant_id
    left join users u on u.id = a.author_user_id
    left join categories c on c.id = a.category_id
    left join official_features f on f.article_id = a.id`;

/**
 * Official Discover journal: the official tenant's articles + creator articles that passed the
 * separate official-recommendation review (featured). Publishing alone never puts a creator
 * article on the official site (SPEC §05, §07).
 */
export async function listJournal(q: Queryable, opts: { officialSlug: string; limit?: number; category?: string }): Promise<PublicArticle[]> {
  const params: unknown[] = [opts.officialSlug, Math.min(opts.limit ?? 12, 50)];
  let extra = '';
  if (opts.category) { params.push(opts.category); extra = ` and c.slug = $3`; }
  return (await q.query<PublicArticle>(
    `${PUBLIC_SELECT}
      where a.published_version is not null and a.status <> 'archived' and a.channel = 'journal'
        and (t.slug = $1 or f.status = 'featured')${extra}
      order by a.published_at desc limit $2`, params)).rows;
}

export async function getPublicArticle(q: Queryable, tenantSlug: string, slug: string) {
  const a = (await q.query<PublicArticle & { blocks: Block[]; source_refs: SourceRef[] }>(
    `${PUBLIC_SELECT.replace('a.published_version as version', 'a.published_version as version, v.blocks, v.source_refs')}
      where t.slug = $1 and a.slug = $2 and a.published_version is not null and a.status <> 'archived' and a.channel = 'journal'`, [tenantSlug, slug])).rows[0];
  if (!a) throw new ProblemError('not_found', 'article not found');
  return { ...a, blocks: publicBlocks(a.blocks) as PublicBlock[] }; // readers never get quiz answers
}

// ── official recommendation (platform governance; owner connection) ──────
export type FeatureDecision = 'reviewed' | 'featured' | 'rejected';

export async function nominateForOfficial(db: Db, articleId: string): Promise<void> {
  const a = (await db.query<{ tenant_id: string; published_version: number | null }>(
    `select tenant_id, published_version from articles where id = $1`, [articleId])).rows[0];
  if (!a) throw new ProblemError('not_found', 'article not found');
  if (a.published_version === null) throw new ProblemError('rule_violation', 'only published articles can be nominated');
  await db.query(
    `insert into official_features (article_id, source_tenant_id, status) values ($1,$2,'candidate') on conflict (article_id) do nothing`,
    [articleId, a.tenant_id]);
}

export async function decideOfficialFeature(db: Db, articleId: string, decision: FeatureDecision, reviewerId: string, note?: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ status: string; source_tenant_id: string }>(`select status, source_tenant_id from official_features where article_id = $1 for update`, [articleId]);
    if (!rows[0]) throw new ProblemError('not_found', 'article was not nominated');
    const order: Record<string, string[]> = { candidate: ['reviewed', 'rejected'], reviewed: ['featured', 'rejected'], featured: ['rejected'], rejected: ['reviewed'] };
    if (!order[rows[0].status]!.includes(decision)) throw new ProblemError('rule_violation', `cannot move from ${rows[0].status} to ${decision}`);
    await tx.query(`update official_features set status = $2, reviewer_id = $3, note = $4, decided_at = now() where article_id = $1`,
      [articleId, decision, reviewerId, note ?? null]);
    await tx.query(`insert into audit_events (actor_id, action, resource_ref, result) values ($1,$2,$3,'succeeded')`,
      [reviewerId, `official_feature.${decision}`, `articles/${articleId}`]);
    // the creator whose article it is gets told (IDs only; the reviewer's note stays in the admin)
    await tx.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'content.official_feature_decided.v1',1,$4)`,
      [randomUUID(), rows[0].source_tenant_id, articleId, JSON.stringify({ article_id: articleId, decision })]);
  });
}
