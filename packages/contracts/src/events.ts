/** Versioned domain events (SPEC §21). Payloads carry IDs only — no PII, credentials or private text. */
export const EVENT_TYPES = [
  'market.observation_verified.v1', 'market.opportunity_approved.v1', 'experiment.completed.v1',
  'market.calendar_updated.v1', 'product.updated.v1', 'content.published.v1',
  'affiliate.report_imported.v1', 'affiliate.adjusted.v1', 'social.publication_requested.v1',
  'social.publication_completed.v1', 'agent.run_completed.v1', 'subscription.changed.v1',
  'privacy.deletion_requested.v1', 'policy.changed.v1', 'outbound.click.v1',
  'site.review_decided.v1', 'site.suspended.v1', 'site.suspension_lifted.v1', 'site.scheduled_published.v1', 'site.schedule_dropped.v1',
  'content.review_decided.v1', 'content.official_feature_decided.v1', 'academy.course_published.v1', 'academy.lesson_added.v1',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface DomainEvent<P = Record<string, unknown>> {
  event_id: string;
  type: EventType;
  tenant_id: string | null;
  aggregate_id: string;
  version: number;
  occurred_at: string;
  payload: P;
}
