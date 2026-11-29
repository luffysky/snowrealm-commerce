import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';
import type { OutboxConsumer, OutboxEvent } from './outbox.ts';

/**
 * In-app notifications — the first outbox subscriber. Each handled event becomes at most one notice for the event's
 * workspace (`notifications.event_id` is unique, on top of the dispatcher's inbox de-dup). Text is a fixed template with
 * the site's name only: reasons and notes are NOT copied (the event carries IDs only, and by delivery time the row may
 * hold a newer reason) — the notice links to the page that shows the current one. Vanished subjects are skipped.
 */
export const NOTIFICATION_EVENT_TYPES = [
  'site.review_decided.v1', 'site.suspended.v1', 'site.suspension_lifted.v1', 'site.scheduled_published.v1', 'site.schedule_dropped.v1',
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

export const notificationsConsumer: OutboxConsumer = {
  name: 'notifications',
  types: NOTIFICATION_EVENT_TYPES,
  async handle(e, q) {
    if (!e.tenant_id) return; // platform-wide events have no workspace to notify
    const n = await siteNotice(q, e);
    if (!n) return;
    await q.query(
      `insert into notifications (tenant_id, event_id, kind, title, body, link) values ($1,$2,$3,$4,$5,$6) on conflict (event_id) do nothing`,
      [e.tenant_id, e.event_id, n.kind, cut(n.title, 80), cut(n.body, 300), n.link]);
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
