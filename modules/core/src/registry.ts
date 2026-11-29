import type { ModuleManifest } from './manifest.ts';

const base: Pick<ModuleManifest, 'entitlements' | 'marketFlags' | 'health' | 'migration'> = {
  entitlements: [], marketFlags: [], health: null, migration: null,
};
const none = { emits: [], consumes: [] };

/**
 * All 16 modules from SPEC §15. Only the P0/P1 vertical-slice modules are `enabled`;
 * everything else is `planned` and fails closed (no routes are mounted for it).
 */
export const MODULES: ModuleManifest[] = [
  { ...base, id: 'core', version: '0.1.0', status: 'enabled', phase: 'P0', owner: 'A', dependencies: [],
    routes: ['GET /api/cron/dispatch-outbox', 'GET /api/cron/retention'], permissions: ['outbox:manage', 'retention:manage'], events: none, health: '/v1/health', migration: '0017_retention',
    rollback: 'redeploy previous build; to pause event delivery remove the dispatch-outbox cron (events keep queueing in outbox)' },
  { ...base, id: 'identity', version: '0.1.0', status: 'enabled', phase: 'P0', owner: 'A', dependencies: [{ id: 'core', range: '^0.1' }],
    routes: [], permissions: [], events: none, migration: '0001_core',
    rollback: 'dev-only synthetic sign-in; disable DEV_AUTH. OIDC integration BLOCKED (SR-002).' },
  { ...base, id: 'tenancy', version: '0.1.0', status: 'enabled', phase: 'P0', owner: 'A', dependencies: [{ id: 'identity', range: '^0.1' }],
    routes: [], permissions: [], events: none, migration: '0001_core', rollback: 'migration down not supported; restore from backup' },
  { ...base, id: 'markets', version: '0.1.0', status: 'enabled', phase: 'P0', owner: 'G', dependencies: [{ id: 'core', range: '^0.1' }],
    routes: ['GET /v1/markets'], permissions: [], events: { emits: ['policy.changed.v1'], consumes: [] }, migration: '0001_core',
    marketFlags: ['affiliate_links', 'price_display', 'ai_advisor', 'billing', 'reviews_summary'], rollback: 'set market status=disabled (fail closed)' },
  { ...base, id: 'catalog', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'G',
    dependencies: [{ id: 'markets', range: '^0.1' }],
    routes: ['GET /v1/products', 'GET /v1/products/{id}', 'GET /v1/products/{id}/review-summary'], permissions: [], events: { emits: ['product.updated.v1'], consumes: [] },
    migration: '0014_evidence', marketFlags: ['price_display', 'reviews_summary'], rollback: 'set products.status=archived; review summary fails closed via markets.flags.reviews_summary=false' },
  { ...base, id: 'tools', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'C',
    dependencies: [{ id: 'catalog', range: '^0.1' }, { id: 'markets', range: '^0.1' }],
    routes: ['POST /v1/tools/compare', 'POST /v1/tools/total-cost', 'POST /v1/tools/advisor'], permissions: [], entitlements: ['compare.max_items'],
    events: none, rollback: 'disable tool registration' },
  { ...base, id: 'affiliate', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'G',
    dependencies: [{ id: 'catalog', range: '^0.1' }, { id: 'tenancy', range: '^0.1' }, { id: 'aegis', range: '^0.1' }],
    routes: ['POST /v1/events/click', 'POST /v1/affiliate/imports'],
    permissions: ['affiliate:manage', 'affiliate:write', 'affiliate:import'],
    events: { emits: ['affiliate.report_imported.v1', 'affiliate.adjusted.v1'], consumes: [] },
    migration: '0001_core', marketFlags: ['affiliate_links'], rollback: 'set affiliate_links.status=disabled; imports are append-only' },
  { ...base, id: 'analytics', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'G',
    dependencies: [{ id: 'tenancy', range: '^0.1' }],
    routes: ['GET /v1/analytics/affiliate'], permissions: ['analytics:read'],
    events: { emits: [], consumes: ['outbound.click.v1', 'affiliate.report_imported.v1'] }, migration: '0001_core', rollback: 'read-only; hide UI' },
  { ...base, id: 'aegis', version: '0.1.0', status: 'enabled', phase: 'P0', owner: 'B', dependencies: [{ id: 'core', range: '^0.1' }],
    routes: ['GET /me', 'GET /v1/me/privacy-requests', 'POST /v1/me/privacy-requests', 'GET /me/privacy/export/{id}'],
    permissions: ['privacy:manage'], events: { emits: ['privacy.deletion_requested.v1'], consumes: [] }, migration: '0009_privacy',
    rollback: 'never disable audit or the deletion ledger (0001_core, 0009_privacy); hide /me privacy UI if needed. Vault: local AES-GCM adapter for dev/test (@sr/vault); production KMS adapter BLOCKED, production fails closed' },
  { ...base, id: 'content', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'D',
    dependencies: [{ id: 'tenancy', range: '^0.1' }, { id: 'catalog', range: '^0.1' }],
    routes: ['GET /v1/articles', 'GET /v1/articles/{ref}', 'POST /v1/articles', 'POST /v1/articles/{ref}/{action}'],
    permissions: ['content:edit', 'content:publish'], events: { emits: ['content.published.v1', 'content.review_decided.v1', 'content.official_feature_decided.v1'], consumes: [] }, migration: '0003_content',
    health: null, rollback: 'archive articles; public reads stop immediately (RLS on published_version)' },
  { ...base, id: 'seo', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'E',
    dependencies: [{ id: 'catalog', range: '^0.1' }, { id: 'content', range: '^0.1' }],
    routes: ['GET /v1/seo/{type}/{key}', 'PUT /v1/seo/{type}/{key}', 'POST /v1/seo/{type}/{key}/{action}', 'GET /sitemap.xml', 'GET /robots.txt', 'GET /llms.txt'],
    permissions: ['content:edit', 'content:publish'], entitlements: ['ai.seo_drafts_monthly'], events: none, migration: '0004_seo',
    marketFlags: [], health: null, rollback: 'unpublish entries (pages fall back to defaults); AI drafting is optional' },
  { ...base, id: 'sites', version: '0.1.0', status: 'enabled', phase: 'P3', owner: 'D',
    dependencies: [{ id: 'content', range: '^0.1' }, { id: 'affiliate', range: '^0.1' }, { id: 'catalog', range: '^0.1' }],
    routes: ['GET /v1/sites/{slug}'], permissions: ['site:manage', 'site:moderate'], migration: '0018_site_review',
    events: { emits: ['site.review_decided.v1', 'site.suspended.v1', 'site.suspension_lifted.v1', 'site.scheduled_published.v1', 'site.schedule_dropped.v1'], consumes: [] },
    rollback: 'unpublish or suspend sites (public page 404s at once); custom domains not built' },
  { ...base, id: 'social', version: '0.2.0', status: 'enabled', phase: 'P4', owner: 'E', dependencies: [{ id: 'content', range: '^0.1' }],
    routes: ['GET /api/cron/social-publish'], permissions: ['social:edit', 'social:publish'], migration: '0025_studio_more',
    events: { emits: ['social.publication_requested.v1', 'social.publication_completed.v1', 'social.publication_held.v1'], consumes: [] },
    rollback: 'remove the social-publish cron (scheduled posts stay queued); only the mock channel exists, real platforms are not connected' },
  { ...base, id: 'intelligence', version: '0.0.1', status: 'planned', phase: 'P5', owner: 'F', dependencies: [{ id: 'aegis', range: '^0.1' }],
    routes: [], permissions: [], events: { emits: ['agent.run_completed.v1'], consumes: [] }, rollback: 'n/a (planned)' },
  { ...base, id: 'academy', version: '0.1.0', status: 'enabled', phase: 'P3', owner: 'D', dependencies: [{ id: 'content', range: '^0.1' }],
    routes: ['GET /v1/academy/courses', 'GET /academy'], permissions: ['academy:manage'], events: { emits: ['academy.course_published.v1', 'academy.lesson_added.v1'], consumes: [] }, migration: '0019_academy',
    rollback: 'unpublish courses (public pages 404); lessons stay ordinary articles; removing a lesson returns it to the journal channel' },
  { ...base, id: 'billing', version: '0.0.1', status: 'planned', phase: 'P6', owner: 'G', dependencies: [{ id: 'tenancy', range: '^0.1' }],
    routes: [], permissions: [], events: { emits: ['subscription.changed.v1'], consumes: [] }, marketFlags: ['billing'], rollback: 'n/a (planned)' },
  { ...base, id: 'guardian', version: '0.0.1', status: 'planned', phase: 'P1', owner: 'B', dependencies: [{ id: 'aegis', range: '^0.1' }],
    routes: [], permissions: [], events: none, rollback: 'n/a (planned)' },
  { ...base, id: 'market_radar', version: '0.1.0', status: 'enabled', phase: 'P1', owner: 'I',
    dependencies: [{ id: 'markets', range: '^0.1' }, { id: 'catalog', range: '^0.1' }, { id: 'analytics', range: '^0.1' }],
    routes: ['GET /v1/calendar', 'GET /calendar'], permissions: ['radar:edit', 'radar:manage'], migration: '0008_market_radar',
    events: { emits: ['market.calendar_updated.v1'], consumes: [] },
    rollback: 'hide /calendar and /admin/radar; data stays (read-only). Opportunities and experiments not built yet.' },
];

export function isModuleEnabled(id: string): boolean {
  return MODULES.find((m) => m.id === id)?.status === 'enabled';
}
