import { ProblemError } from '@sr/contracts';
import type { Queryable, TenantContext } from '@sr/db';
import { checkSeo, EMPTY_FIELDS, RESOURCE_TYPES, SeoFields, type ResourceType } from './fields.ts';

export * from './fields.ts';
export * from './facts.ts';
export * from './ai.ts';

type Ctx = Pick<TenantContext, 'tenantId' | 'userId' | 'permissions'>;
const need = (ctx: Ctx, p: string) => { if (!ctx.permissions.has(p)) throw new ProblemError('forbidden', `missing permission ${p}`); };

export function assertResource(type: string, key: string): asserts type is ResourceType {
  if (!(RESOURCE_TYPES as readonly string[]).includes(type)) throw new ProblemError('not_found', 'unknown resource type');
  if (!/^[a-z0-9/_-]{1,120}$/i.test(key)) throw new ProblemError('not_found', 'invalid resource key');
}

export interface SeoEntry extends SeoFields {
  id: string; resource_type: ResourceType; resource_key: string; version: number; ai_assisted: boolean; ai_provider: string | null;
  has_unpublished_changes: boolean; updated_at: string; published_version: number | null; published_at: string | null;
}

const ENTRY_SELECT = `select e.id, e.resource_type, e.resource_key, e.version, e.meta_title, e.meta_description, e.canonical_path, e.noindex,
  e.answer_summary, e.key_facts, e.faqs, e.ai_assisted, e.ai_provider, e.has_unpublished_changes, e.updated_at,
  p.version as published_version, p.published_at
  from seo_entries e left join seo_published p on p.tenant_id = e.tenant_id and p.resource_type = e.resource_type and p.resource_key = e.resource_key and p.locale = e.locale`;

export async function getEntry(q: Queryable, type: ResourceType, key: string): Promise<SeoEntry | null> {
  return (await q.query<SeoEntry>(`${ENTRY_SELECT} where e.tenant_id = app_tenant_id() and e.resource_type = $1 and e.resource_key = $2 and e.locale = 'zh-TW'`, [type, key])).rows[0] ?? null;
}

export async function listEntries(q: Queryable): Promise<SeoEntry[]> {
  return (await q.query<SeoEntry>(`${ENTRY_SELECT} where e.tenant_id = app_tenant_id() order by e.updated_at desc`)).rows;
}

/** Save a draft. Optimistic concurrency: base_version must match (0 for a new entry). */
export async function saveEntry(q: Queryable, ctx: Ctx, input: { type: ResourceType; key: string; base_version: number; fields: unknown; ai_provider?: string | null }) {
  need(ctx, 'content:edit');
  const f = SeoFields.safeParse(input.fields);
  if (!f.success) throw new ProblemError('bad_request', 'SEO 欄位格式錯誤', f.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const cur = await getEntry(q, input.type, input.key);
  if ((cur?.version ?? 0) !== input.base_version) throw new ProblemError('conflict', `已被其他人更新（目前版本 ${cur?.version ?? 0}）`);
  const v = f.data;
  const ai = input.ai_provider ?? null;
  if (!cur) {
    await q.query(
      `insert into seo_entries (tenant_id, resource_type, resource_key, meta_title, meta_description, canonical_path, noindex, answer_summary, key_facts, faqs, ai_assisted, ai_provider, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [ctx.tenantId, input.type, input.key, v.meta_title, v.meta_description, v.canonical_path, v.noindex, v.answer_summary,
        JSON.stringify(v.key_facts), JSON.stringify(v.faqs), !!ai, ai, ctx.userId]);
  } else {
    await q.query(
      `update seo_entries set version = version + 1, meta_title = $2, meta_description = $3, canonical_path = $4, noindex = $5, answer_summary = $6,
              key_facts = $7, faqs = $8, ai_assisted = ai_assisted or $9, ai_provider = coalesce($10, ai_provider), has_unpublished_changes = true,
              updated_by = $11, updated_at = now()
        where id = $1`,
      [cur.id, v.meta_title, v.meta_description, v.canonical_path, v.noindex, v.answer_summary, JSON.stringify(v.key_facts), JSON.stringify(v.faqs), !!ai, ai, ctx.userId]);
  }
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'seo.save',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `seo/${input.type}/${input.key}`]);
  return { version: (cur?.version ?? 0) + 1, checks: checkSeo(v) };
}

/** Publish the current draft as the public snapshot. Requires content:publish (SPEC D06: 發布需審核). */
export async function publishEntry(q: Queryable, ctx: Ctx, type: ResourceType, key: string, version: number) {
  need(ctx, 'content:publish');
  const e = await getEntry(q, type, key);
  if (!e) throw new ProblemError('not_found', 'nothing to publish');
  if (e.version !== version) throw new ProblemError('conflict', `已被其他人更新（目前版本 ${e.version}）`);
  const data: SeoFields = SeoFields.parse({ meta_title: e.meta_title, meta_description: e.meta_description, canonical_path: e.canonical_path, noindex: e.noindex,
    answer_summary: e.answer_summary, key_facts: e.key_facts, faqs: e.faqs });
  await q.query(
    `insert into seo_published (tenant_id, resource_type, resource_key, locale, entry_id, version, data, published_by)
     values ($1,$2,$3,'zh-TW',$4,$5,$6,$7)
     on conflict (tenant_id, resource_type, resource_key, locale) do update set entry_id = excluded.entry_id, version = excluded.version,
       data = excluded.data, published_by = excluded.published_by, published_at = now()`,
    [ctx.tenantId, type, key, e.id, e.version, JSON.stringify(data), ctx.userId]);
  await q.query(`update seo_entries set has_unpublished_changes = false where id = $1`, [e.id]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'seo.publish',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `seo/${type}/${key}`]);
}

export async function unpublishEntry(q: Queryable, ctx: Ctx, type: ResourceType, key: string) {
  need(ctx, 'content:publish');
  await q.query(`delete from seo_published where tenant_id = $1 and resource_type = $2 and resource_key = $3`, [ctx.tenantId, type, key]);
  await q.query(`update seo_entries set has_unpublished_changes = true where tenant_id = $1 and resource_type = $2 and resource_key = $3`, [ctx.tenantId, type, key]);
}

/** Public read: the published snapshot for a page of an active tenant, or null. */
export async function getPublishedSeo(q: Queryable, tenantSlug: string, type: ResourceType, key: string): Promise<SeoFields | null> {
  const r = (await q.query<{ data: SeoFields }>(
    `select p.data from seo_published p join tenants t on t.id = p.tenant_id
      where t.slug = $1 and p.resource_type = $2 and p.resource_key = $3 and p.locale = 'zh-TW'`, [tenantSlug, type, key])).rows[0];
  return r?.data ?? null;
}

export async function listPublishedNoindex(q: Queryable, tenantSlug: string): Promise<Set<string>> {
  const rows = (await q.query<{ resource_type: string; resource_key: string }>(
    `select p.resource_type, p.resource_key from seo_published p join tenants t on t.id = p.tenant_id
      where t.slug = $1 and (p.data->>'noindex')::boolean = true`, [tenantSlug])).rows;
  return new Set(rows.map((r) => `${r.resource_type}:${r.resource_key}`));
}

/** Monthly AI drafting budget per workspace (SPEC §12: Free 創作者 AI 點數 50). Counted from the audit log. */
export const AI_MONTHLY_LIMIT = 50;
export async function aiUsageThisMonth(q: Queryable): Promise<number> {
  return (await q.query<{ n: number }>(
    `select count(*)::int as n from audit_events where tenant_id = app_tenant_id() and action = 'seo.ai_draft'
       and created_at >= date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei'`)).rows[0]?.n ?? 0;
}
export async function recordAiUsage(q: Queryable, ctx: Ctx, ref: string, provider: string) {
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'seo.ai_draft',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `${ref}#${provider}`]);
}

export interface SeoResource { type: ResourceType; key: string; label: string; group: string; path: string }

/** Every page the official workspace can optimise. */
export async function listSeoResources(q: Queryable): Promise<SeoResource[]> {
  const cats = (await q.query<{ slug: string; name: string }>(`select slug, name from categories order by sort, name`)).rows;
  const prods = (await q.query<{ id: string; name: string; cat: string }>(
    `select p.id, p.name, c.name as cat from products p join categories c on c.id = p.category_id where p.status = 'published' order by c.sort, p.name`)).rows;
  const arts = (await q.query<{ id: string; title: string; slug: string; tenant_slug: string }>(
    `select a.id, v.title, a.slug, t.slug as tenant_slug from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version
       join tenants t on t.id = a.tenant_id where a.tenant_id = app_tenant_id() and a.published_version is not null and a.status <> 'archived' order by a.published_at desc`)).rows;
  return [
    { type: 'home', key: 'home', label: '首頁', group: '頁面', path: '/' },
    { type: 'journal', key: 'journal', label: '選購指南列表', group: '頁面', path: '/journal' },
    ...cats.map((c) => ({ type: 'category' as const, key: c.slug, label: c.name, group: '分類頁', path: `/search?category=${c.slug}` })),
    ...prods.map((p) => ({ type: 'product' as const, key: p.id, label: p.name, group: `商品・${p.cat}`, path: `/products/${p.id}` })),
    ...arts.map((a) => ({ type: 'article' as const, key: a.id, label: a.title, group: '文章', path: `/journal/${a.tenant_slug}/${a.slug}` })),
  ];
}

export { EMPTY_FIELDS };
