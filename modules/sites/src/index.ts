import { createHash } from 'node:crypto';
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
  review_state: 'none' | 'pending' | 'approved' | 'rejected'; review_note: string | null; review_requested_at: string | null;
  verified_at: string | null;
  /** The draft differs from what is live. */
  has_unpublished_changes: boolean;
  /** sha-256 of the current draft (text fields + blocks); what a review approves. */
  draft_hash: string;
  /** Publishing is allowed now: verified, and for a first publication the draft is exactly what was approved. */
  can_publish: boolean;
  /** Why publishing is not allowed yet (shown to the creator). */
  publish_blocker: string | null;
  /** A scheduled publication of the draft as it was when scheduled. */
  scheduled_publish_at: string | null;
  /** The draft changed after scheduling: the schedule will be dropped when it comes due. */
  schedule_stale: boolean;
  /** Why the last schedule was dropped, if it was. */
  schedule_note: string | null;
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

const COLS = `id, slug, status, title, tagline, about, theme, seo_description, blocks, published, published_version, published_at, suspended_reason,
  review_state, review_hash, review_note, review_requested_at, verified_hash, verified_at, scheduled_publish_at, scheduled_hash, schedule_note`;
const draftOf = (r: SiteDraft): SiteDraft => ({ title: r.title, tagline: r.tagline, about: r.about, theme: r.theme, seo_description: r.seo_description });
const sameDraft = (a: SiteDraft & { blocks: SiteBlock[] }, b: SiteSnapshot | null) => !!b
  && (Object.keys(draftOf(a)) as Array<keyof SiteDraft>).every((k) => a[k] === b[k])
  && JSON.stringify(a.blocks) === JSON.stringify(blocksOf(b));

/** Canonical hash of what a reviewer approves: the draft text fields and the block layout. */
export function siteDraftHash(d: SiteDraft & { blocks: SiteBlock[] }): string {
  const canon = JSON.stringify([d.title, d.tagline, d.about, d.theme, d.seo_description, d.blocks]);
  return createHash('sha256').update(canon).digest('hex');
}

type RawSite = Omit<SiteRow, 'has_unpublished_changes' | 'draft_hash' | 'can_publish' | 'publish_blocker' | 'schedule_stale'> & { review_hash: string | null; verified_hash: string | null; scheduled_hash: string | null };

function toRow(r: RawSite): SiteRow {
  const blocks = blocksOf({ blocks: r.blocks });
  const draft_hash = siteDraftHash({ ...draftOf(r), blocks });
  const firstTime = r.published_version === 0;
  let publish_blocker: string | null = null;
  if (r.status === 'suspended') publish_blocker = '站點已被平台暫停';
  else if (!r.verified_at) publish_blocker = r.review_state === 'pending' ? '已送審，等待平台審核' : r.review_state === 'rejected' ? '審核未通過，修改後請重新送審' : '第一次公開前需要送審';
  else if (firstTime && r.verified_hash && r.verified_hash !== draft_hash) publish_blocker = '審核通過後內容有修改，請重新送審';
  const { review_hash: _rh, verified_hash: _vh, scheduled_hash, ...rest } = r;
  return {
    ...rest, blocks, draft_hash, can_publish: publish_blocker === null, publish_blocker,
    scheduled_publish_at: r.scheduled_publish_at ? new Date(r.scheduled_publish_at).toISOString() : null,
    schedule_stale: !!scheduled_hash && scheduled_hash !== draft_hash,
    published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
    review_requested_at: r.review_requested_at ? new Date(r.review_requested_at).toISOString() : null,
    verified_at: r.verified_at ? new Date(r.verified_at).toISOString() : null,
    has_unpublished_changes: !sameDraft({ ...draftOf(r), blocks }, r.published),
  };
}

// ── workspace (run inside withTenant; RLS scopes everything to the caller's tenant) ──
export async function getOwnSite(q: Queryable): Promise<SiteRow | null> {
  const r = (await q.query<RawSite>(`select ${COLS} from sites where tenant_id = app_tenant_id()`)).rows[0];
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
/** Domain event in the same transaction as the change (transactional outbox, SPEC §21). Payload: IDs and codes only. */
async function emit(q: Queryable, tenantId: string, type: string, siteId: string, payload: Record<string, unknown>): Promise<void> {
  await q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values (gen_random_uuid(), $1, $2, $3, 1, $4)`,
    [tenantId, siteId, type, JSON.stringify({ site_id: siteId, ...payload })]);
}

/** Writes a new published version from the current draft (caller has checked that publishing is allowed). */
async function doPublish(q: Queryable, s: SiteRow, tenantId: string, actorId: string | null, action: string): Promise<number> {
  const version = s.published_version + 1;
  const snapshot: SiteSnapshot = { ...draftOf(s), blocks: s.blocks, version };
  await q.query(`update sites set status = 'published', published = $2, published_version = $3, published_at = now(), updated_at = now(),
                        scheduled_publish_at = null, scheduled_hash = null where id = $1`, [s.id, JSON.stringify(snapshot), version]);
  await q.query(`insert into site_versions (site_id, tenant_id, version, snapshot, published_by) values ($1,$2,$3,$4,$5)`,
    [s.id, tenantId, version, JSON.stringify(snapshot), actorId]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`,
    [tenantId, actorId, `${action}@v${version}`, `sites/${s.id}`]);
  return version;
}

/** Publishes the current draft as a new version. A suspended site cannot be published by its owner. */
export async function publishSite(q: Queryable, ctx: { tenantId: string; userId: string }): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '尚未建立品牌站');
  if (s.status === 'suspended') throw new ProblemError('rule_violation', `站點已被平台暫停：${s.suspended_reason ?? ''}`);
  if (s.status === 'archived') throw new ProblemError('conflict', '站點已封存');
  if (s.status === 'published' && !s.has_unpublished_changes) return s;
  if (!s.can_publish) throw new ProblemError('rule_violation', s.publish_blocker ?? '目前不能發布');
  await doPublish(q, s, ctx.tenantId, ctx.userId, 'site.publish');
  return (await getOwnSite(q))!;
}

export const SCHEDULE_LIMITS = { minMinutes: 5, maxDays: 90 } as const;

/**
 * Schedules the current draft for publication at `at`. The schedule is bound to the draft's hash: editing the draft
 * afterwards makes the run drop the schedule instead of publishing something nobody scheduled.
 */
export async function scheduleSitePublish(q: Queryable, ctx: { tenantId: string; userId: string }, at: Date, now = new Date()): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '尚未建立品牌站');
  if (!s.can_publish) throw new ProblemError('rule_violation', s.publish_blocker ?? '目前不能發布');
  if (s.status === 'published' && !s.has_unpublished_changes) throw new ProblemError('conflict', '草稿與公開版本相同，不需要排程');
  const ms = at.getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms < SCHEDULE_LIMITS.minMinutes * 60_000 || ms > SCHEDULE_LIMITS.maxDays * 86_400_000) {
    throw new ProblemError('bad_request', `排程時間需在 ${SCHEDULE_LIMITS.minMinutes} 分鐘後、${SCHEDULE_LIMITS.maxDays} 天內`);
  }
  await q.query(`update sites set scheduled_publish_at = $2, scheduled_hash = $3, schedule_note = null, updated_at = now() where id = $1`,
    [s.id, at.toISOString(), s.draft_hash]);
  await audit(q, ctx, `site.schedule@${at.toISOString()}`);
  return (await getOwnSite(q))!;
}

export async function cancelSiteSchedule(q: Queryable, ctx: { tenantId: string; userId: string }): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s?.scheduled_publish_at) throw new ProblemError('not_found', '沒有排程');
  await q.query(`update sites set scheduled_publish_at = null, scheduled_hash = null, updated_at = now() where id = $1`, [s.id]);
  await audit(q, ctx, 'site.schedule_cancel');
  return (await getOwnSite(q))!;
}

/**
 * Cron: publishes due scheduled sites (owner connection). A schedule is dropped, with a note for the creator, when the
 * draft changed since scheduling or the site can no longer publish (suspended, archived, not verified).
 */
export async function runScheduledSitePublishing(db: Db, now = new Date()): Promise<{ published: string[]; dropped: Array<{ slug: string; reason: string }> }> {
  return db.transaction(async (tx) => {
    const due = (await tx.query<RawSite & { tenant_id: string }>(
      `select tenant_id, ${COLS} from sites where scheduled_publish_at is not null and scheduled_publish_at <= $1 order by scheduled_publish_at for update`,
      [now.toISOString()])).rows;
    const published: string[] = [], dropped: Array<{ slug: string; reason: string }> = [];
    for (const raw of due) {
      const s = toRow(raw);
      const tenantActive = (await tx.query(`select 1 from tenants where id = $1 and status = 'active'`, [raw.tenant_id])).rows.length > 0;
      const reason = !tenantActive ? '工作空間已停用'
        : s.status === 'suspended' ? '站點已被平台暫停'
        : s.status === 'archived' ? '站點已封存'
        : raw.scheduled_hash !== s.draft_hash ? '排程後內容有修改，排程已取消，請重新排程'
        : !s.can_publish ? (s.publish_blocker ?? '目前不能發布') : null;
      if (reason) {
        await tx.query(`update sites set scheduled_publish_at = null, scheduled_hash = null, schedule_note = $2, updated_at = now() where id = $1`, [s.id, reason.slice(0, 200)]);
        await tx.query(`insert into audit_events (tenant_id, action, resource_ref, result) values ($1,'site.schedule_dropped',$2,'failed')`, [raw.tenant_id, `sites/${s.id}`]);
        await emit(tx, raw.tenant_id, 'site.schedule_dropped.v1', s.id, {});
        dropped.push({ slug: s.slug, reason });
        continue;
      }
      const version = await doPublish(tx, s, raw.tenant_id, null, 'site.scheduled_publish');
      await emit(tx, raw.tenant_id, 'site.scheduled_published.v1', s.id, { version });
      await tx.query(`update sites set schedule_note = null where id = $1`, [s.id]);
      published.push(s.slug);
    }
    return { published, dropped };
  });
}

/** Submits the current draft for the platform's first-publication review. The review is bound to the draft's hash. */
export async function submitSiteForReview(q: Queryable, ctx: { tenantId: string; userId: string }): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '尚未建立品牌站');
  if (s.status === 'suspended' || s.status === 'archived') throw new ProblemError('rule_violation', '目前不能送審');
  if (s.verified_at && s.published_version > 0) throw new ProblemError('conflict', '站點已通過審核，可以直接發布');
  if (s.verified_at && s.can_publish) throw new ProblemError('conflict', '已通過審核，可以直接發布');
  await q.query(`update sites set review_state = 'pending', review_hash = $2, review_requested_at = now(), updated_at = now() where id = $1`, [s.id, s.draft_hash]);
  await audit(q, ctx, 'site.submit_review');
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

/**
 * Drag-and-drop reorder: `order` lists the current block indices in their new order. Refused unless it is a
 * permutation of the current layout and the draft is still the one the editor saw (`expectHash`).
 */
export async function reorderSiteBlocks(q: Queryable, ctx: { tenantId: string; userId: string }, order: unknown, expectHash: string): Promise<SiteRow> {
  const s = await getOwnSite(q);
  if (!s) throw new ProblemError('not_found', '請先建立品牌站');
  if (s.draft_hash !== expectHash) throw new ProblemError('conflict', '版面已在別處被修改，請重新整理後再排序');
  const n = s.blocks.length;
  const ok = Array.isArray(order) && order.length === n && order.every((i) => Number.isInteger(i) && i >= 0 && i < n) && new Set(order).size === n;
  if (!ok) throw new ProblemError('bad_request', '排序資料不正確');
  return saveSiteBlocks(q, ctx, (order as number[]).map((i) => s.blocks[i]!));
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
    await emit(tx, r.tenant_id, 'site.suspended.v1', r.id, {});
  });
}

/**
 * Platform review of a submitted site (owner connection). Approval is bound to the submitted hash: if the creator
 * changed the draft after submitting, approval is refused. Rejection needs a reason the creator will see.
 */
export async function reviewSite(db: Db, staffId: string, slug: string, decision: 'approve' | 'reject', note = ''): Promise<void> {
  await db.transaction(async (tx) => {
    const r = (await tx.query<RawSite & { tenant_id: string }>(`select tenant_id, ${COLS} from sites where slug = $1 for update`, [slug])).rows[0];
    if (!r) throw new ProblemError('not_found', 'site not found');
    if (r.review_state !== 'pending' || !r.review_hash) throw new ProblemError('conflict', '這個站點沒有待審的送審');
    const current = siteDraftHash({ ...draftOf(r), blocks: blocksOf({ blocks: r.blocks }) });
    const why = cleanText(note, 300);
    if (decision === 'approve') {
      if (current !== r.review_hash) throw new ProblemError('conflict', '送審後內容已被修改，請創作者重新送審');
      await tx.query(`update sites set review_state = 'approved', review_note = $2, verified_hash = $3, verified_at = now(), verified_by = $4, updated_at = now() where id = $1`,
        [r.id, why || null, r.review_hash, staffId]);
    } else {
      if (why.length < 5) throw new ProblemError('bad_request', '退回需要寫明原因（創作者看得到）');
      await tx.query(`update sites set review_state = 'rejected', review_note = $2, updated_at = now() where id = $1`, [r.id, why]);
    }
    await tx.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`,
      [r.tenant_id, staffId, `site.review_${decision}`, `sites/${r.id}#${r.review_hash.slice(0, 12)}`]);
    await emit(tx, r.tenant_id, 'site.review_decided.v1', r.id, { decision });
  });
}

export async function liftSuspension(db: Db, staffId: string, slug: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = (await tx.query<{ id: string; tenant_id: string }>(`update sites set status = 'draft', suspended_reason = null, updated_at = now() where slug = $1 and status = 'suspended' returning id, tenant_id`, [slug])).rows[0];
    if (!r) throw new ProblemError('not_found', 'suspended site not found');
    await tx.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'site.lift_suspension',$3,'succeeded')`, [r.tenant_id, staffId, `sites/${r.id}`]);
    await emit(tx, r.tenant_id, 'site.suspension_lifted.v1', r.id, {});
  });
}

export interface PlatformSiteRow { slug: string; tenant_name: string; tenant_status: string; status: SiteRow['status']; title: string;
  published_version: number; published_at: string | null; suspended_reason: string | null; updated_at: string;
  review_state: SiteRow['review_state']; review_requested_at: string | null; verified: boolean;
  /** The submitted draft, for the reviewer (pending reviews only). */
  draft: (SiteDraft & { blocks: SiteBlock[]; changed_since_submit: boolean }) | null }

/** Platform desk: every site, newest change first. Owner connection (platform governance), like the privacy desk. */
export async function listAllSites(db: Db): Promise<PlatformSiteRow[]> {
  const rows = (await db.query<RawSite & { tenant_name: string; tenant_status: string; updated_at: string }>(
    `select t.name as tenant_name, t.status as tenant_status, s.updated_at, ${COLS.split(',').map((c) => `s.${c.trim()}`).join(', ')}
       from sites s join tenants t on t.id = s.tenant_id
      order by s.review_state = 'pending' desc, s.status = 'suspended' desc, s.updated_at desc limit 200`)).rows;
  return rows.map((r) => {
    const blocks = blocksOf({ blocks: r.blocks });
    const pending = r.review_state === 'pending';
    return {
      slug: r.slug, tenant_name: r.tenant_name, tenant_status: r.tenant_status, status: r.status, title: r.published?.title ?? r.title,
      published_version: r.published_version, published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
      suspended_reason: r.suspended_reason, updated_at: new Date(r.updated_at).toISOString(),
      review_state: r.review_state, review_requested_at: r.review_requested_at ? new Date(r.review_requested_at).toISOString() : null,
      verified: !!r.verified_at,
      draft: pending ? { ...draftOf(r), blocks, changed_since_submit: siteDraftHash({ ...draftOf(r), blocks }) !== r.review_hash } : null,
    };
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
      where a.tenant_id = $1 and a.published_version is not null and a.status <> 'archived' and a.channel = 'journal'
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
