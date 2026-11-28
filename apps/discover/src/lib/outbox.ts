import 'server-only';
import type { OutboxConsumer } from '@sr/core';

/**
 * Subscribers of domain events (SPEC §21). The dispatcher delivers each event to every consumer listed
 * here that names its type, at least once, with inbox de-dup per consumer.
 *
 * Empty for now: the modules that will subscribe (Studio, Intelligence, Billing, newsletter) are not built
 * yet. Until then the dispatcher closes events as sent with zero deliveries; when a consumer is added,
 * earlier events can be replayed to it from /admin/outbox.
 */
export const OUTBOX_CONSUMERS: readonly OutboxConsumer[] = [];
