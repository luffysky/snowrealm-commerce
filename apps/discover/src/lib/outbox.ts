import 'server-only';
import { notificationsConsumer, type OutboxConsumer } from '@sr/core';

/**
 * Subscribers of domain events (SPEC §21). The dispatcher delivers each event to every consumer listed here that
 * names its type, at least once, with inbox de-dup per consumer. Earlier events can be replayed to a newly added
 * consumer from /admin/outbox.
 * - notifications: site events → in-app notices for the site's workspace (/admin/notifications).
 */
export const OUTBOX_CONSUMERS: readonly OutboxConsumer[] = [notificationsConsumer];
