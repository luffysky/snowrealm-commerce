import 'server-only';
import { dispatchOutbox, notificationsConsumer, type OutboxConsumer } from '@sr/core';
import type { Db } from '@sr/db';

/**
 * Subscribers of domain events (SPEC §21). The dispatcher delivers each event to every consumer listed here that
 * names its type, at least once, with inbox de-dup per consumer. Earlier events can be replayed to a newly added
 * consumer from /admin/outbox.
 * - notifications: site events → in-app notices for the site's workspace (/admin/notifications).
 */
export const OUTBOX_CONSUMERS: readonly OutboxConsumer[] = [notificationsConsumer];

/** Best-effort delivery right after an admin action, so notices don't wait for the 5-minute cron (which retries anyway). */
export async function dispatchNow(db: Db): Promise<void> {
  await dispatchOutbox(db, OUTBOX_CONSUMERS).catch((e) => console.error('[outbox] immediate dispatch failed', e));
}
