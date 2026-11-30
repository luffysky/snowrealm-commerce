import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';
import type { OutboxConsumer, OutboxEvent } from './outbox.ts';

/**
 * In-app notifications — the first outbox subscriber. Each handled event becomes at most one notice per workspace
 * (`notifications (tenant_id, event_id)` is unique, on top of the dispatcher's inbox de-dup). Text is a fixed template with
 * the site's name only: reasons and notes are NOT copied (the event carries IDs only, and by delivery time the row may
 * hold a newer reason) — the notice links to the page that shows the current one. Vanished subjects are skipped.
 */
export const NOTIFICATION_EVENT_TYPES = [
  'site.review_decided.v1', 'site.suspended.v1', 'site.suspension_lifted.v1', 'site.scheduled_published.v1', 'site.schedule_dropped.v1',
  'content.review_decided.v1', 'content.published.v1', 'content.official_feature_decided.v1',
  'academy.course_published.v1', 'academy.lesson_added.v1', 'social.publication_completed.v1', 'social.publication_held.v1',
  'product_radar.schedule_paused.v1',
] as const;

interface Notice { kind: string; title: string; body: string; link: string | null }
const cut = (s: string | null | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

async function siteNotice(q: Queryable, e: OutboxEvent): Promise<Notice | null> {
  const siteId = String((e.payload as { site_id?: unknown }).site_id ?? e.aggregate_id);
  const s = (await q.query<{ slug: string; title: string }>(
    `select slug, coalesce(published->>'title', title) as title from sites where id = $1`, [siteId])).rows[0];
  if (!s) return null;
  const link = '/admin/site';
  const name = `「${cut(s.title, 30)}」`;
  switch (e.type) {
    case 'site.review_decided.v1': {
      const approved = (e.payload as { decision?: string }).decision === 'approve';
      return approved
        ? { kind: 'site.review_approved', title: `品牌站${name}審核通過`, body: '現在可以發布了。', link }
        : { kind: 'site.review_rejected', title: `品牌站${name}審核未通過`, body: '原因請到品牌站設定查看，修改後可以重新送審。', link };
    }
    case 'site.suspended.v1':
      return { kind: 'site.suspended', title: `品牌站${name}已被平台暫停`, body: '公開頁已下架，原因請到品牌站設定查看。', link };
    case 'site.suspension_lifted.v1':
      return { kind: 'site.suspension_lifted', title: `品牌站${name}已解除暫停`, body: '站點回到草稿，確認內容後可以重新發布。', link };
    case 'site.scheduled_published.v1':
      return { kind: 'site.scheduled_published', title: `品牌站${name}已依排程發布`, body: `版本 v${Number((e.payload as { version?: unknown }).version) || '?'}`, link: `/c/${s.slug}` };
    case 'site.schedule_dropped.v1':
      return { kind: 'site.schedule_dropped', title: `品牌站${name}的排程沒有發布`, body: '排程已取消，原因請到品牌站設定查看，需要時請重新排程。', link };
    default:
      return null;
  }
}

async function articleNotice(q: Queryable, e: OutboxEvent): Promise<Notice | null> {
  const id = String((e.payload as { article_id?: unknown }).article_id ?? e.aggregate_id);
  const a = (await q.query<{ slug: string; channel: string; tenant_slug: string; title: string; published: boolean }>(
    `select a.slug, a.channel, t.slug as tenant_slug, v.title, a.published_version is not null as published
       from articles a join tenants t on t.id = a.tenant_id
       join article_versions v on v.article_id = a.id and v.version = coalesce(a.published_version, a.current_version)
      where a.id = $1`, [id])).rows[0];
  if (!a) return null;
  const name = `《${cut(a.title, 30)}》`;
  const admin = '/admin/content';
  const pub = a.published && a.channel === 'journal' ? `/journal/${a.tenant_slug}/${a.slug}` : admin;
  const p = e.payload as { decision?: string; scheduled?: boolean };
  switch (e.type) {
    case 'content.review_decided.v1':
      return p.decision === 'approve'
        ? { kind: 'content.approved', title: `文章${name}已核准`, body: '核准綁定這個版本的內容；現在可以發布或排程。', link: admin }
        : { kind: 'content.rejected', title: `文章${name}被退回`, body: '請到內容管理查看並修改後重新送審。', link: admin };
    case 'content.published.v1':
      if (!p.scheduled) return null; // a manual publish was done by the people who would be notified
      return { kind: 'content.scheduled_published', title: `文章${name}已依排程發布`, body: '', link: pub };
    case 'content.official_feature_decided.v1': {
      const d = p.decision;
      if (d === 'featured') return { kind: 'content.featured', title: `文章${name}獲選為官方推薦`, body: '保留你的署名與連結，出現在 SnowRealm 選購指南。', link: pub };
      if (d === 'rejected') return { kind: 'content.feature_rejected', title: `文章${name}這次沒有選入官方推薦`, body: '文章仍在你的品牌站公開，不受影響。', link: admin };
      if (d === 'reviewed') return { kind: 'content.feature_reviewing', title: `文章${name}已進入官方推薦審核`, body: '', link: admin };
      return null;
    }
    default:
      return null;
  }
}

async function radarNotice(q: Queryable, e: OutboxEvent): Promise<Notice | null> {
  if (e.type !== 'product_radar.schedule_paused.v1') return null;
  const s = (await q.query<{ name: string }>(`select name from pr_scheduled_searches where id = $1`, [String((e.payload as { schedule_id?: unknown }).schedule_id ?? e.aggregate_id)])).rows[0];
  if (!s) return null;
  return { kind: 'product_radar.schedule_paused', title: `定時搜尋「${cut(s.name, 30)}」已自動暫停`, body: '連續失敗多次，請到 Product Radar 定時搜尋查看後再恢復。', link: '/admin/product-radar/schedules' };
}

function socialNotice(e: OutboxEvent): Notice | null {
  if (e.type === 'social.publication_held.v1') {
    return { kind: 'social.publication_held', title: '社群貼文暫停發布：文章有變動，需要重新核准', body: '到 Studio 更新貼文到最新版本後再核准、排程。', link: '/admin/studio' };
  }
  const p = e.payload as { published?: number; failed?: number };
  const ok = Number(p.published) || 0, bad = Number(p.failed) || 0;
  return bad > 0
    ? { kind: 'social.publication_partial', title: `社群貼文發布完成：${ok} 個渠道成功、${bad} 個失敗`, body: '失敗的渠道請到 Studio 查看原因。', link: '/admin/studio' }
    : { kind: 'social.publication_done', title: `社群貼文已發布到 ${ok} 個渠道`, body: '', link: '/admin/studio' };
}

/** Academy updates go to every active creator workspace (the Academy is for creators). */
async function academyNotices(q: Queryable, e: OutboxEvent): Promise<Array<{ tenantId: string; n: Notice }>> {
  const p = e.payload as { course_id?: string; article_id?: string };
  const c = (await q.query<{ slug: string; title: string; status: string }>(`select slug, title, status from academy_courses where id = $1`, [p.course_id ?? e.aggregate_id])).rows[0];
  if (!c || c.status !== 'published') return [];
  let n: Notice | null = null;
  if (e.type === 'academy.course_published.v1') {
    n = { kind: 'academy.course_published', title: `創作者學院新課程：《${cut(c.title, 30)}》`, body: '', link: `/academy/${c.slug}` };
  } else if (e.type === 'academy.lesson_added.v1' && p.article_id) {
    const l = (await q.query<{ slug: string; title: string }>(
      `select a.slug, v.title from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version where a.id = $1`, [p.article_id])).rows[0];
    if (l) n = { kind: 'academy.lesson_added', title: `《${cut(c.title, 24)}》新增章節`, body: cut(l.title, 120), link: `/academy/${c.slug}/${l.slug}` };
  }
  if (!n) return [];
  const tenants = (await q.query<{ id: string }>(`select id from tenants where kind = 'creator' and status = 'active'`)).rows;
  return tenants.map((t) => ({ tenantId: t.id, n: n! }));
}

export const notificationsConsumer: OutboxConsumer = {
  name: 'notifications',
  types: NOTIFICATION_EVENT_TYPES,
  async handle(e, q) {
    let targets: Array<{ tenantId: string; n: Notice }> = [];
    if (e.type.startsWith('academy.')) targets = await academyNotices(q, e);
    else if (e.tenant_id) { // workspace events: notify the workspace the event belongs to
      const n = e.type.startsWith('site.') ? await siteNotice(q, e) : e.type.startsWith('social.') ? socialNotice(e)
        : e.type.startsWith('product_radar.') ? await radarNotice(q, e) : await articleNotice(q, e);
      if (n) targets = [{ tenantId: e.tenant_id, n }];
    }
    for (const { tenantId, n } of targets) {
      await q.query(
        `insert into notifications (tenant_id, event_id, kind, title, body, link) values ($1,$2,$3,$4,$5,$6) on conflict (tenant_id, event_id) do nothing`,
        [tenantId, e.event_id, n.kind, cut(n.title, 80), cut(n.body, 300), n.link]);
    }
  },
};

// ── workspace reads (withTenant; RLS keeps them to the caller's workspace) ──
export interface NotificationRow { id: string; kind: string; title: string; body: string; link: string | null; created_at: string; read_at: string | null }

export async function listNotifications(q: Queryable, limit = 50): Promise<NotificationRow[]> {
  return (await q.query<NotificationRow>(
    `select id, kind, title, body, link, created_at, read_at from notifications order by created_at desc limit $1`, [Math.min(200, Math.max(1, limit))])).rows
    .map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString(), read_at: r.read_at ? new Date(r.read_at).toISOString() : null }));
}

export async function unreadNotificationCount(q: Queryable): Promise<number> {
  return Number((await q.query<{ n: number }>(`select count(*)::int as n from notifications where read_at is null`)).rows[0]?.n ?? 0);
}

/** Marks one notice (or all, with id = 'all') as read in the caller's workspace. */
export async function markNotificationsRead(q: Queryable, id: string): Promise<number> {
  if (id === 'all') return (await q.query(`update notifications set read_at = now() where read_at is null returning 1`)).rows.length;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ProblemError('bad_request', 'bad id');
  const r = await q.query(`update notifications set read_at = now() where id = $1 and read_at is null returning 1`, [id]);
  return r.rows.length;
}
