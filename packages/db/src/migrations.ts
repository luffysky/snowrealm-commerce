/**
 * SQL migrations (SPEC §16–18). Single source of truth; `pnpm db:export` writes them to
 * packages/db/migrations/*.sql for external tooling (Neon / CI).
 *
 * Conventions: UUID PKs, timestamptz UTC, money = bigint minor units + ISO 4217,
 * every tenant table has tenant_id NOT NULL + composite FKs + RLS (FORCE).
 * Runtime role `app_runtime` has no BYPASSRLS and no DDL.
 */
export interface Migration { id: string; sql: string }

const m0001_core = /* sql */ `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_runtime') then
    create role app_runtime nologin nobypassrls;
  end if;
end $$;

create or replace function app_tenant_id() returns uuid language sql stable as $$
  select nullif(current_setting('app.tenant_id', true), '')::uuid
$$;
create or replace function app_user_id() returns uuid language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- ── markets / governance ────────────────────────────────────────────────
create table markets (
  id text primary key check (id ~ '^[A-Z]{2}$'),
  name text not null,
  default_locale text not null,
  currency char(3) not null,
  timezone text not null,
  policy_version text not null,
  status text not null check (status in ('active','pilot','pending_review','disabled')),
  flags jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create table locales (
  market_id text not null references markets(id),
  locale text not null,
  primary key (market_id, locale)
);

-- ── identity / tenancy ──────────────────────────────────────────────────
create table users (
  id uuid primary key default gen_random_uuid(),
  identity_subject text not null unique,
  display_name text not null,
  status text not null default 'active' check (status in ('active','suspended','deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table tenants (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references users(id),
  kind text not null check (kind in ('official','creator')),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  status text not null default 'active' check (status in ('active','suspended','archived')),
  market_id text not null references markets(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table roles (role_key text primary key, description text not null);
create table permissions (permission_key text primary key, description text not null);
create table role_permissions (
  role_key text not null references roles(role_key),
  permission_key text not null references permissions(permission_key),
  primary key (role_key, permission_key)
);
create table memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  role_key text not null references roles(role_key),
  status text not null default 'active' check (status in ('active','invited','revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create index memberships_user_status on memberships(user_id, status);

create table module_registry (
  module_id text primary key,
  version text not null,
  manifest_hash text not null,
  status text not null check (status in ('enabled','disabled','planned')),
  updated_at timestamptz not null default now()
);
create table tenant_modules (
  tenant_id uuid not null references tenants(id),
  module_id text not null references module_registry(module_id),
  enabled boolean not null default false,
  config_version int not null default 1,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, module_id)
);

-- ── catalog (public, not tenant-scoped) ─────────────────────────────────
create table brands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique
);
create table categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references categories(id),
  slug text not null unique,
  name text not null,
  locale text not null default 'zh-TW'
);
create table product_sources (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  external_id text,
  source_url text,
  license text not null,
  fetched_at timestamptz not null,
  expires_at timestamptz
);
create table products (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  category_id uuid not null references categories(id),
  model text not null,
  name text not null,
  summary text,
  pros text[] not null default '{}',
  cons text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  source_ref uuid references product_sources(id),
  updated_at timestamptz not null default now()
);
create index products_brand_model on products(brand_id, model);
create table product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  sku text not null,
  gtin text,
  label text not null,
  variant_attrs jsonb not null default '{}',
  unique (product_id, sku)
);
create table spec_definitions (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references categories(id),
  key text not null check (key ~ '^[a-z0-9_]+$'),
  label text not null,
  type text not null check (type in ('number','text','boolean','enum')),
  canonical_unit text,
  validation jsonb not null default '{}',
  sort int not null default 0,
  unique (category_id, key)
);
create table product_specs (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references product_variants(id),
  spec_id uuid not null references spec_definitions(id),
  value_json jsonb not null,
  source_id uuid not null references product_sources(id),
  verified_at timestamptz,
  unique (variant_id, spec_id)
);
create table offers (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references product_variants(id),
  market_id text not null references markets(id),
  provider text not null,
  merchant_name text not null,
  price_minor bigint not null check (price_minor >= 0),
  currency char(3) not null,
  availability text not null check (availability in ('in_stock','limited','out_of_stock','unknown')),
  source_id uuid not null references product_sources(id),
  observed_at timestamptz not null,
  valid_until timestamptz not null,
  updated_at timestamptz not null default now()
);
create index offers_variant_market_valid on offers(variant_id, market_id, valid_until);
create table offer_cost_components (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references offers(id),
  kind text not null check (kind in ('shipping','tax','discount','fee','other')),
  label text not null,
  amount_minor bigint,
  currency char(3) not null,
  source_id uuid references product_sources(id),
  observed_at timestamptz,
  unknown_reason text,
  -- unknown cost must never be stored as zero (QA-14)
  check ((amount_minor is null) = (unknown_reason is not null))
);
create table compatibility_rules (
  rule_key text not null,
  version int not null,
  category_pair text not null,
  expression jsonb not null,
  source text not null,
  primary key (rule_key, version)
);

-- ── affiliate (tenant-scoped) ───────────────────────────────────────────
create table affiliate_programs (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  market_id text not null references markets(id),
  name text not null,
  policy_version text not null,
  capabilities jsonb not null default '{}',
  status text not null check (status in ('mock','sandbox','authorized','disabled')),
  unique (provider, market_id)
);
create table affiliate_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  program_id uuid not null references affiliate_programs(id),
  external_ref text not null,
  -- only a Vault reference is ever stored; never a token (SPEC §17)
  credential_ref text check (credential_ref is null or credential_ref like 'vault://%'),
  state text not null default 'pending' check (state in ('pending','active','revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, program_id, external_ref)
);
create table affiliate_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  account_id uuid not null,
  offer_id uuid not null references offers(id),
  destination text not null check (destination ~ '^https://'),
  tracking jsonb not null default '{}',
  status text not null default 'pending_review' check (status in ('pending_review','active','disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, account_id) references affiliate_accounts(tenant_id, id)
);
create index affiliate_links_tenant_updated on affiliate_links(tenant_id, updated_at);
create table affiliate_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  account_id uuid not null,
  file_hash text not null,
  period_start date not null,
  period_end date not null,
  parser_version text not null,
  state text not null check (state in ('processing','completed','failed')),
  row_count int not null default 0,
  inserted_count int not null default 0,
  updated_count int not null default 0,
  duplicate_count int not null default 0,
  adjusted_count int not null default 0,
  unknown_count int not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, account_id, file_hash),
  foreign key (tenant_id, account_id) references affiliate_accounts(tenant_id, id),
  check (period_end >= period_start)
);
create table affiliate_transactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  account_id uuid not null,
  import_id uuid not null,
  external_event_id text not null,
  metric_type text not null check (metric_type in ('sale','lead')),
  link_id uuid,
  attribution text not null check (attribution in ('matched','unknown')),
  amount_minor bigint not null,
  currency char(3) not null,
  commission_minor bigint not null,
  status text not null check (status in ('pending','confirmed','rejected')),
  occurred_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  -- re-importing the same report never double counts (AC-05)
  unique (tenant_id, account_id, external_event_id, metric_type),
  foreign key (tenant_id, account_id) references affiliate_accounts(tenant_id, id),
  foreign key (tenant_id, import_id) references affiliate_imports(tenant_id, id),
  foreign key (tenant_id, link_id) references affiliate_links(tenant_id, id),
  check ((attribution = 'matched') = (link_id is not null))
);
create table affiliate_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  transaction_id uuid not null,
  import_id uuid not null,
  external_adjustment_id text not null,
  delta_minor bigint not null,
  reason text not null,
  occurred_at timestamptz not null,
  unique (tenant_id, transaction_id, external_adjustment_id),
  foreign key (tenant_id, transaction_id) references affiliate_transactions(tenant_id, id),
  foreign key (tenant_id, import_id) references affiliate_imports(tenant_id, id)
);
create table tenant_recommendations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  variant_id uuid not null references product_variants(id),
  link_id uuid,
  editorial_note text,
  status text not null default 'candidate' check (status in ('candidate','reviewed','featured','rejected')),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, link_id) references affiliate_links(tenant_id, id)
);

-- ── analytics / audit / outbox ──────────────────────────────────────────
create table events (
  event_id uuid primary key,
  tenant_id uuid references tenants(id),
  type text not null,
  occurred_at timestamptz not null,
  market text,
  session_pseudonym text,
  link_id uuid,
  placement text,
  properties_allowlisted jsonb not null default '{}'
);
create index events_tenant_type_time on events(tenant_id, type, occurred_at);
create table audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  tenant_id uuid references tenants(id),
  action text not null,
  resource_ref text not null,
  result text not null check (result in ('allowed','denied','succeeded','failed')),
  request_id text,
  created_at timestamptz not null default now()
);
create table outbox (
  event_id uuid primary key,
  tenant_id uuid references tenants(id),
  aggregate_id uuid not null,
  type text not null,
  version int not null,
  payload jsonb not null,
  state text not null default 'pending' check (state in ('pending','sent','dead')),
  attempt int not null default 0,
  created_at timestamptz not null default now()
);

-- ── RLS ─────────────────────────────────────────────────────────────────
alter table users enable row level security;
alter table users force row level security;
create policy users_self on users using (id = app_user_id());

alter table memberships enable row level security;
alter table memberships force row level security;
create policy memberships_visible on memberships
  using (user_id = app_user_id() or tenant_id = app_tenant_id());

do $$
declare t text;
begin
  foreach t in array array['tenant_modules','affiliate_accounts','affiliate_links','affiliate_imports',
    'affiliate_transactions','affiliate_adjustments','tenant_recommendations','events','audit_events','outbox']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())',
      t || '_tenant_isolation', t);
  end loop;
end $$;

-- ── grants for the runtime role (no DDL, no BYPASSRLS) ──────────────────
grant usage on schema public to app_runtime;
grant select on markets, locales, roles, permissions, role_permissions, module_registry,
  brands, categories, product_sources, products, product_variants, spec_definitions,
  product_specs, offers, offer_cost_components, compatibility_rules, affiliate_programs to app_runtime;
grant select (id, display_name, status) on users to app_runtime;
grant select (id, kind, name, slug, status, market_id) on tenants to app_runtime;
grant select on memberships, tenant_modules to app_runtime;
grant select, insert, update on affiliate_accounts, affiliate_links, affiliate_imports, tenant_recommendations to app_runtime;
grant select, insert on affiliate_adjustments, events, audit_events, outbox to app_runtime;
grant select, insert, update (status, updated_at) on affiliate_transactions to app_runtime;

-- ── narrow SECURITY DEFINER entry points for anonymous traffic ──────────
-- Anonymous visitors can follow an active link and record a click, without
-- ever reading another tenant's tracking data or destinations in bulk.
create or replace function record_outbound_click(
  p_event_id uuid, p_link_id uuid, p_placement text, p_market text, p_session text
) returns text language plpgsql security definer set search_path = public as $$
declare v_dest text; v_tenant uuid;
begin
  select l.destination, l.tenant_id into v_dest, v_tenant
    from affiliate_links l join tenants t on t.id = l.tenant_id
   where l.id = p_link_id and l.status = 'active' and t.status = 'active';
  if v_dest is null then return null; end if;
  insert into events(event_id, tenant_id, type, occurred_at, market, session_pseudonym, link_id, placement)
  values (p_event_id, v_tenant, 'outbound.click.v1', now(), p_market, left(p_session, 64), p_link_id, left(p_placement, 32))
  on conflict (event_id) do nothing;
  return v_dest;
end $$;

create or replace function public_links_for_offers(p_tenant_slug text, p_offer_ids uuid[])
returns table(offer_id uuid, link_id uuid) language sql stable security definer set search_path = public as $$
  select distinct on (l.offer_id) l.offer_id, l.id
    from affiliate_links l join tenants t on t.id = l.tenant_id
   where t.slug = p_tenant_slug and t.status = 'active' and l.status = 'active'
     and l.offer_id = any(p_offer_ids)
   order by l.offer_id, l.created_at
$$;

-- Site-click ranking (本站點擊). Explicitly NOT market-wide sales (T06).
create or replace function public_click_ranking(p_market text, p_days int, p_limit int)
returns table(variant_id uuid, clicks bigint) language sql stable security definer set search_path = public as $$
  select o.variant_id, count(*)::bigint
    from events e
    join affiliate_links l on l.id = e.link_id
    join offers o on o.id = l.offer_id
   where e.type = 'outbound.click.v1' and e.market = p_market
     and e.occurred_at > now() - make_interval(days => greatest(1, least(p_days, 90)))
   group by o.variant_id
   order by 2 desc
   limit greatest(1, least(p_limit, 50))
$$;

revoke all on function record_outbound_click(uuid, uuid, text, text, text) from public;
revoke all on function public_links_for_offers(text, uuid[]) from public;
revoke all on function public_click_ranking(text, int, int) from public;
grant execute on function record_outbound_click(uuid, uuid, text, text, text) to app_runtime;
grant execute on function public_links_for_offers(text, uuid[]) to app_runtime;
grant execute on function public_click_ranking(text, int, int) to app_runtime;
`;

/** Presentation + merchandising fields for the Discover UI. Editorial tags are not reviews or ratings. */
const m0002_merchandising = /* sql */ `
alter table categories
  add column icon text not null default 'grid',
  add column sort int not null default 0;
alter table products
  add column art text not null default 'box',
  add column accent text not null default '#62756B',
  add column tags text[] not null default '{}',
  add column highlights jsonb not null default '[]',
  add column released_at date;
alter table offers
  add column delivery_note text,
  add column promo_note text;
create index products_tags on products using gin (tags);
`;

/**
 * Content (SPEC §07, §17). Articles are tenant-owned; anyone may read a *published* version of an
 * article whose tenant is active (suspension stops public visibility, AC-04). Drafts stay private.
 * Body is structured blocks (no raw HTML) so UGC can never inject markup or scripts.
 * Official recommendation is a separate platform decision (candidate → reviewed → featured/rejected).
 */
const m0003_content = /* sql */ `
create table articles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  locale text not null default 'zh-TW',
  status text not null default 'draft' check (status in ('draft','review','approved','scheduled','published','archived')),
  current_version int not null default 1,
  published_version int,
  approved_version int,
  approved_hash text,
  approved_by uuid references users(id),
  scheduled_at timestamptz,
  published_at timestamptz,
  author_user_id uuid not null references users(id),
  category_id uuid references categories(id),
  hero_art text not null default 'box',
  hero_accent text not null default '#62756B',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, slug, locale),
  check (status <> 'scheduled' or scheduled_at is not null),
  check (status <> 'published' or (published_version is not null and published_at is not null)),
  check (published_version is null or published_version <= current_version)
);
create index articles_tenant_updated on articles(tenant_id, updated_at);
create index articles_public on articles(status, published_at desc);

create table article_versions (
  tenant_id uuid not null,
  article_id uuid not null,
  version int not null check (version > 0),
  title text not null check (length(title) between 2 and 120),
  excerpt text not null default '',
  blocks jsonb not null check (jsonb_typeof(blocks) = 'array'),
  source_refs jsonb not null default '[]',
  content_hash text not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  primary key (article_id, version),
  foreign key (tenant_id, article_id) references articles(tenant_id, id)
);

create table official_features (
  article_id uuid primary key references articles(id),
  source_tenant_id uuid not null references tenants(id),
  status text not null check (status in ('candidate','reviewed','featured','rejected')),
  note text,
  reviewer_id uuid references users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

alter table articles enable row level security;
alter table articles force row level security;
create policy articles_tenant on articles using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
-- a published article stays readable at its published_version while a newer draft is being revised
create policy articles_public_read on articles for select using (
  published_version is not null and status <> 'archived'
  and exists (select 1 from tenants t where t.id = articles.tenant_id and t.status = 'active'));

alter table article_versions enable row level security;
alter table article_versions force row level security;
create policy article_versions_tenant on article_versions using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy article_versions_public_read on article_versions for select using (
  exists (select 1 from articles a where a.id = article_versions.article_id and a.published_version = article_versions.version));

-- official features are platform-governed: readable by all, writable only by the platform (owner connection)
grant select on articles, article_versions, official_features to app_runtime;
grant insert, update on articles to app_runtime;
grant insert on article_versions to app_runtime;
`;

/**
 * SEO / GEO / AEO (SPEC §11). Drafts (incl. AI-assisted drafts) are tenant-private; only the
 * published snapshot is public. AI output is never published without a human publishing it (L1).
 */
const m0004_seo = /* sql */ `
create table seo_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  resource_type text not null check (resource_type in ('home','journal','category','product','article')),
  resource_key text not null check (length(resource_key) between 1 and 120),
  locale text not null default 'zh-TW',
  version int not null default 1,
  meta_title text not null default '',
  meta_description text not null default '',
  canonical_path text,
  noindex boolean not null default false,
  answer_summary text not null default '',
  key_facts jsonb not null default '[]' check (jsonb_typeof(key_facts) = 'array'),
  faqs jsonb not null default '[]' check (jsonb_typeof(faqs) = 'array'),
  ai_assisted boolean not null default false,
  ai_provider text,
  has_unpublished_changes boolean not null default true,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, resource_type, resource_key, locale)
);

create table seo_published (
  tenant_id uuid not null references tenants(id),
  resource_type text not null,
  resource_key text not null,
  locale text not null default 'zh-TW',
  entry_id uuid not null,
  version int not null,
  data jsonb not null,
  published_by uuid references users(id),
  published_at timestamptz not null default now(),
  primary key (tenant_id, resource_type, resource_key, locale),
  foreign key (tenant_id, entry_id) references seo_entries(tenant_id, id)
);

alter table seo_entries enable row level security;
alter table seo_entries force row level security;
create policy seo_entries_tenant on seo_entries using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());

alter table seo_published enable row level security;
alter table seo_published force row level security;
create policy seo_published_tenant on seo_published using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy seo_published_public on seo_published for select using (
  exists (select 1 from tenants t where t.id = seo_published.tenant_id and t.status = 'active'));

grant select, insert, update on seo_entries to app_runtime;
grant select, insert, update, delete on seo_published to app_runtime;
`;

/**
 * T07 優惠探索 (SPEC §06): authorised promotions only, each with source, observation time and an end
 * time. Expired or withdrawn deals are never shown. Discounts are money in minor units or a percent
 * stated by the source — we never compute a "was" price ourselves.
 */
const m0005_promotions = /* sql */ `
create table promotions (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references offers(id),
  kind text not null check (kind in ('price_drop','coupon','card_rebate','bundle','event')),
  title text not null check (length(title) between 2 and 80),
  description text not null default '',
  coupon_code text check (coupon_code is null or coupon_code ~ '^[A-Z0-9-]{3,24}$'),
  was_price_minor bigint check (was_price_minor is null or was_price_minor > 0),
  discount_minor bigint check (discount_minor is null or discount_minor > 0),
  discount_percent numeric(5,2) check (discount_percent is null or (discount_percent > 0 and discount_percent < 100)),
  currency char(3) not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  terms text not null default '',
  source_id uuid not null references product_sources(id),
  observed_at timestamptz not null,
  status text not null default 'active' check (status in ('active','withdrawn')),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (kind <> 'coupon' or coupon_code is not null)
);
create index promotions_window on promotions(status, ends_at, starts_at);
grant select on promotions to app_runtime;
`;

/**
 * Blog upgrades (informed by the Insight / AI島 review, docs/blog-reference-insight-ai-island.md):
 * - series as a first-class table with ordering
 * - search_text maintained by a trigger from title + excerpt + blocks (works for every writer, CJK-safe ILIKE)
 * - preview links: random token stored only as a hash, expiring and revocable; anonymous access only
 *   through a narrow SECURITY DEFINER function
 */
const m0006_blog = /* sql */ `
create table article_series (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  title text not null check (length(title) between 2 and 80),
  description text not null default '',
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, slug)
);
alter table articles add column series_id uuid, add column series_order int check (series_order is null or series_order between 1 and 999),
  add constraint articles_series_fk foreign key (tenant_id, series_id) references article_series(tenant_id, id);

alter table article_versions add column search_text text not null default '';
create or replace function article_versions_search_text() returns trigger language plpgsql as $$
begin
  new.search_text := lower(concat_ws(' ', new.title, new.excerpt, (
    select string_agg(concat_ws(' ', b->>'text', b->>'note',
             (select string_agg(i, ' ') from jsonb_array_elements_text(coalesce(b->'items', '[]'::jsonb)) i)), ' ')
      from jsonb_array_elements(new.blocks) b)));
  return new;
end $$;
create trigger article_versions_search before insert or update of title, excerpt, blocks on article_versions
  for each row execute function article_versions_search_text();
update article_versions set title = title;

create table article_preview_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  article_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, article_id) references articles(tenant_id, id),
  check (expires_at > created_at)
);

alter table article_series enable row level security;
alter table article_series force row level security;
create policy article_series_tenant on article_series using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy article_series_public on article_series for select using (
  exists (select 1 from tenants t where t.id = article_series.tenant_id and t.status = 'active'));

alter table article_preview_tokens enable row level security;
alter table article_preview_tokens force row level security;
create policy article_preview_tokens_tenant on article_preview_tokens using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());

grant select, insert, update on article_series to app_runtime;
grant select, insert, update (revoked_at) on article_preview_tokens to app_runtime;

-- Anonymous preview: the hash of a valid, unexpired, unrevoked token returns the CURRENT version (draft
-- included) of that one article. Nothing else is reachable through it.
create or replace function preview_article(p_token_hash text)
returns table(article_id uuid, tenant_slug text, tenant_name text, tenant_kind text, slug text, status text, version int,
              title text, excerpt text, blocks jsonb, source_refs jsonb, hero_art text, hero_accent text, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, t.slug, t.name, t.kind, a.slug, a.status, v.version, v.title, v.excerpt, v.blocks, v.source_refs, a.hero_art, a.hero_accent, p.expires_at
    from article_preview_tokens p
    join articles a on a.id = p.article_id
    join tenants t on t.id = a.tenant_id and t.status = 'active'
    join article_versions v on v.article_id = a.id and v.version = a.current_version
   where p.token_hash = p_token_hash and p.revoked_at is null and p.expires_at > now()
$$;
revoke all on function preview_article(text) from public;
grant execute on function preview_article(text) to app_runtime;
`;

/**
 * Reader comments. Every comment starts `pending`; only moderators of the article's tenant can approve.
 * Anonymous readers can only (a) insert through submit_article_comment(), which checks the article is
 * published and applies a per-submitter rate limit, and (b) read approved comments. The submitter hash
 * (salted, daily-rotating, computed in the app) is never granted to app_runtime for reading.
 */
const m0007_comments = /* sql */ `
create table article_comments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  article_id uuid not null,
  author_name text not null check (length(author_name) between 1 and 30),
  body text not null check (length(body) between 2 and 1000),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitter_hash text not null,
  moderated_by uuid references users(id),
  moderated_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, article_id) references articles(tenant_id, id)
);
create index article_comments_article on article_comments(article_id, status, created_at);
create index article_comments_submitter on article_comments(submitter_hash, created_at);

alter table article_comments enable row level security;
alter table article_comments force row level security;
create policy article_comments_tenant on article_comments using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy article_comments_public on article_comments for select using (
  status = 'approved' and exists (select 1 from articles a join tenants t on t.id = a.tenant_id and t.status = 'active'
                                   where a.id = article_comments.article_id and a.published_version is not null and a.status <> 'archived'));
grant select (id, tenant_id, article_id, author_name, body, status, moderated_by, moderated_at, reject_reason, created_at) on article_comments to app_runtime;
grant update (status, moderated_by, moderated_at, reject_reason) on article_comments to app_runtime;

create or replace function submit_article_comment(p_article_id uuid, p_name text, p_body text, p_submitter_hash text)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare v_tenant uuid; v_id uuid;
begin
  select a.tenant_id into v_tenant from articles a join tenants t on t.id = a.tenant_id and t.status = 'active'
   where a.id = p_article_id and a.published_version is not null and a.status <> 'archived';
  if v_tenant is null then raise exception 'article not open for comments' using errcode = 'P0002'; end if;
  if length(coalesce(p_submitter_hash, '')) < 16 then raise exception 'missing submitter' using errcode = '22023'; end if;
  if (select count(*) from article_comments where submitter_hash = p_submitter_hash and created_at > now() - interval '10 minutes') >= 3
     or (select count(*) from article_comments where submitter_hash = p_submitter_hash and article_id = p_article_id and status = 'pending') >= 5 then
    raise exception 'too many comments' using errcode = 'P0001';
  end if;
  insert into article_comments (tenant_id, article_id, author_name, body, submitter_hash)
  values (v_tenant, p_article_id, p_name, p_body, p_submitter_hash) returning id into v_id;
  return v_id;
end $$;
revoke all on function submit_article_comment(uuid, text, text, text) from public;
grant execute on function submit_article_comment(uuid, text, text, text) to app_runtime;
`;

/**
 * Market Radar P1 basics (SPEC §04, §24, SR-009, QA-15).
 * - research_sources: the source + licence matrix. Every use (internal research, public display,
 *   derived metrics) is its own flag, and so are prices, reviews and rankings. Unknown licence → fail closed.
 * - market_observations: evidence rows with URL, period, region, unit, sample/denominator (null = unknown),
 *   method and review status. Only verified rows from a source approved for public display are public.
 * - calendar_events: shopping festivals per market with IANA timezone. Candidates stay "candidate" until
 *   a reviewer confirms them against an official announcement URL; nothing is auto-published.
 */
const m0008_market_radar = /* sql */ `
create table research_sources (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  key text not null check (key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name text not null check (length(name) between 2 and 80),
  kind text not null check (kind in ('search_trends','bestseller','affiliate_report','official_stats','industry_report','survey','first_party','platform_trends')),
  url text check (url is null or url ~ '^https://'),
  markets text[] not null default '{}',
  access_method text not null check (access_method in ('api','manual','import','none')),
  license_status text not null default 'unknown' check (license_status in ('unknown','pending','approved','restricted','denied')),
  allow_internal boolean not null default false,
  allow_public_display boolean not null default false,
  allow_derived boolean not null default false,
  show_prices boolean not null default false,
  show_reviews boolean not null default false,
  show_rankings boolean not null default false,
  legal_owner text,
  terms_url text check (terms_url is null or terms_url ~ '^https://'),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  next_review_at date,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, key),
  -- nothing is usable until the licence is approved
  check (license_status = 'approved' or not (allow_internal or allow_public_display or allow_derived or show_prices or show_reviews or show_rankings))
);

create table market_observations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  source_id uuid not null,
  market_id text not null references markets(id),
  category_slug text,
  metric text not null check (length(metric) between 2 and 80),
  value numeric not null,
  unit text not null check (length(unit) between 1 and 20),
  sample_size int check (sample_size is null or sample_size > 0),
  denominator text,
  period_start date not null,
  period_end date not null,
  region text not null default '',
  method text not null default '' ,
  evidence_url text check (evidence_url is null or evidence_url ~ '^https://'),
  status text not null default 'draft' check (status in ('draft','verified','rejected')),
  verified_by uuid references users(id),
  verified_at timestamptz,
  review_note text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, source_id) references research_sources(tenant_id, id),
  check (period_end >= period_start)
);
create index market_observations_lookup on market_observations(market_id, status, period_end desc);

create table calendar_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  market_id text not null references markets(id),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name text not null check (length(name) between 2 and 60),
  kind text not null check (kind in ('shopping_festival','holiday','platform_sale','season')),
  starts_on date not null,
  ends_on date not null,
  timezone text not null,
  date_status text not null default 'candidate' check (date_status in ('candidate','confirmed','cancelled')),
  source_url text check (source_url is null or source_url ~ '^https://'),
  confirmed_by uuid references users(id),
  confirmed_at timestamptz,
  themes text[] not null default '{}',
  notes text not null default '',
  updated_at timestamptz not null default now(),
  unique (tenant_id, market_id, slug, starts_on),
  check (ends_on >= starts_on),
  check (date_status <> 'confirmed' or source_url is not null)
);
create index calendar_events_upcoming on calendar_events(market_id, ends_on);

alter table research_sources enable row level security;
alter table research_sources force row level security;
create policy research_sources_tenant on research_sources using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
alter table market_observations enable row level security;
alter table market_observations force row level security;
create policy market_observations_tenant on market_observations using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
alter table calendar_events enable row level security;
alter table calendar_events force row level security;
create policy calendar_events_tenant on calendar_events using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy calendar_events_public on calendar_events for select using (
  date_status <> 'cancelled' and exists (select 1 from tenants t where t.id = calendar_events.tenant_id and t.status = 'active' and t.kind = 'official'));

grant select, insert, update on research_sources, market_observations, calendar_events to app_runtime;

-- Public evidence: verified rows whose source is licensed for public display. Source name is returned
-- so every public number carries its attribution.
create or replace function public_market_observations(p_market text, p_category text default null)
returns table(id uuid, metric text, value numeric, unit text, sample_size int, denominator text, period_start date, period_end date,
              region text, method text, evidence_url text, category_slug text, source_name text, source_url text, verified_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.metric, o.value, o.unit, o.sample_size, o.denominator, o.period_start, o.period_end, o.region, o.method, o.evidence_url,
         o.category_slug, s.name, s.url, o.verified_at
    from market_observations o
    join research_sources s on s.id = o.source_id and s.license_status = 'approved' and s.allow_public_display
    join tenants t on t.id = o.tenant_id and t.status = 'active' and t.kind = 'official'
   where o.status = 'verified' and o.market_id = p_market and (p_category is null or o.category_slug = p_category)
   order by o.period_end desc, o.metric
   limit 100
$$;
revoke all on function public_market_observations(text, text) from public;
grant execute on function public_market_observations(text, text) to app_runtime;

-- permissions for existing databases (fresh databases get them from the seed, which runs after this)
insert into permissions (permission_key, description)
  select * from (values ('radar:edit', '登錄市場觀測與節日'), ('radar:manage', '審核來源授權與觀測')) v(k, d)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select r, p from (values ('owner','radar:edit'), ('owner','radar:manage'), ('editor','radar:edit')) v(r, p)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

/**
 * Buyer privacy (SPEC §19 consent_records / privacy_requests, §23 SEC-06, QA-10).
 * - consent_records is append-only: the current state of a purpose is its latest row
 * - privacy_requests: one open request per kind per user; deadlines come from the market rule
 *   (TW PDPA: access/export 15 days, correction/deletion 30 days, each extendable once)
 * - deletion needs a recent step-up and is executed by platform staff; the runtime role can only
 *   create or cancel its own requests (trigger), never mark them done
 * - deletion_ledger keeps only ids so a restored backup can re-apply deletions
 */
const m0009_privacy = /* sql */ `
create table consent_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  purpose text not null check (purpose in ('analytics','personalization','price_alerts','marketing_email')),
  state text not null check (state in ('granted','withdrawn')),
  policy_version text not null,
  source text not null default 'buyer_center',
  recorded_at timestamptz not null default now()
);
create index consent_records_current on consent_records(user_id, purpose, recorded_at desc);

create table privacy_requests (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references users(id),
  kind text not null check (kind in ('access','export','correct','delete')),
  status text not null default 'received' check (status in ('received','in_progress','completed','rejected','cancelled')),
  market_id text not null references markets(id),
  details text not null default '' check (length(details) <= 1000),
  due_at timestamptz not null,
  extended_until timestamptz,
  extension_reason text,
  step_up_at timestamptz,
  resolution_note text,
  resolution_ref text,
  handled_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  check (kind <> 'delete' or step_up_at is not null),
  check (extended_until is null or (extended_until > due_at and extension_reason is not null))
);
create unique index privacy_requests_one_open on privacy_requests(subject_id, kind) where status in ('received','in_progress');
create index privacy_requests_queue on privacy_requests(status, due_at);

create table deletion_ledger (
  subject_id uuid primary key,
  request_id uuid not null,
  executed_at timestamptz not null default now()
);

alter table consent_records enable row level security;
alter table consent_records force row level security;
create policy consent_records_self on consent_records using (user_id = app_user_id()) with check (user_id = app_user_id());
alter table privacy_requests enable row level security;
alter table privacy_requests force row level security;
create policy privacy_requests_self on privacy_requests using (subject_id = app_user_id()) with check (subject_id = app_user_id());
alter table deletion_ledger enable row level security;
alter table deletion_ledger force row level security;

grant select, insert on consent_records to app_runtime;
grant select, insert on privacy_requests to app_runtime;
grant update (status, updated_at) on privacy_requests to app_runtime;

-- the runtime role (a signed-in buyer) may only cancel its own request while it is still "received"
create or replace function privacy_requests_guard() returns trigger language plpgsql as $$
begin
  if current_user = 'app_runtime' then
    if tg_op = 'INSERT' and (new.status <> 'received' or new.resolution_ref is not null or new.handled_by is not null) then
      raise exception 'new privacy requests start as received' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and not (old.status = 'received' and new.status = 'cancelled') then
      raise exception 'only a received request can be cancelled by its subject' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger privacy_requests_guard before insert or update on privacy_requests for each row execute function privacy_requests_guard();

insert into permissions (permission_key, description)
  select 'privacy:manage', '處理隱私請求' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select 'owner', 'privacy:manage' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

/**
 * Market Radar research workflow (SPEC §03/§04, §19 research_opportunities / experiments, QA-15).
 * - competitors: public-research notes; a claimed advantage stays a hypothesis until tested
 * - research_opportunities: approval needs verified, licensed evidence and is bound to a content hash
 * - experiments: pre-registered plan (hypothesis, audience, period, metric, min sample, stop rule,
 *   budget) is frozen once registered (trigger); experiment_results are append-only with uncertainty
 */
const m0010_research = /* sql */ `
create table competitors (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null check (length(name) between 2 and 60),
  url text check (url is null or url ~ '^https://'),
  segment text not null default '',
  learning text not null default '',
  features text not null default '',
  pricing text not null default '',
  audience text not null default '',
  traffic_flow text not null default '',
  strengths text not null default '',
  weaknesses text not null default '',
  policy_notes text not null default '',
  differentiation text not null default '',
  claim_status text not null default 'hypothesis' check (claim_status in ('hypothesis','tested')),
  tested_at timestamptz,
  observed_on date,
  evidence_url text check (evidence_url is null or evidence_url ~ '^https://'),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name),
  check (claim_status = 'hypothesis' or (tested_at is not null and evidence_url is not null))
);

create table research_opportunities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  title text not null check (length(title) between 4 and 80),
  hypothesis text not null check (length(hypothesis) between 10 and 600),
  market_id text not null references markets(id),
  category_slug text,
  evidence_refs uuid[] not null default '{}',
  demand smallint not null check (demand between 1 and 5),
  fit smallint not null check (fit between 1 and 5),
  effort smallint not null check (effort between 1 and 5),
  risk smallint not null check (risk between 1 and 5),
  score int not null,
  score_version text not null,
  cost_note text not null default '',
  affiliate_status text not null default 'unknown' check (affiliate_status in ('unknown','pending','approved','not_needed')),
  state text not null default 'draft' check (state in ('draft','review','approved','rejected','archived')),
  version int not null default 1,
  content_hash text not null,
  approved_hash text,
  reviewer_id uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- coalesce: a NULL comparison would otherwise make the CHECK pass
  check (state <> 'approved' or coalesce(approved_hash = content_hash and cardinality(evidence_refs) > 0, false))
);

create table experiments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  key text not null check (key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  opportunity_id uuid references research_opportunities(id),
  hypothesis text not null check (length(hypothesis) between 10 and 600),
  audience text not null check (length(audience) between 4 and 200),
  market_id text not null references markets(id),
  variants text[] not null check (cardinality(variants) between 2 and 6),
  primary_metric text not null check (length(primary_metric) between 2 and 80),
  min_sample_per_variant int not null check (min_sample_per_variant >= 30),
  starts_on date not null,
  ends_on date not null,
  stop_rule text not null check (length(stop_rule) between 10 and 400),
  budget_minor bigint not null check (budget_minor >= 0),
  currency char(3) not null,
  plan_hash text,
  state text not null default 'draft' check (state in ('draft','registered','running','stopped','completed')),
  registered_by uuid references users(id),
  registered_at timestamptz,
  conclusion text check (conclusion in ('positive','negative','no_difference','inconclusive')),
  conclusion_note text,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, key),
  check (ends_on > starts_on),
  check (state = 'draft' or (plan_hash is not null and registered_at is not null)),
  check ((state in ('stopped','completed')) = (conclusion is not null))
);

create table experiment_results (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  experiment_id uuid not null references experiments(id),
  variant text not null,
  sample_n int not null check (sample_n >= 0),
  value numeric not null,
  ci_low numeric not null,
  ci_high numeric not null,
  computed_at timestamptz not null default now(),
  check (ci_low <= value and value <= ci_high)
);
create index experiment_results_latest on experiment_results(experiment_id, variant, computed_at desc);

-- a registered plan can't be edited: only state/conclusion fields may change afterwards
create or replace function experiments_freeze_plan() returns trigger language plpgsql as $$
begin
  if old.state <> 'draft' and (new.hypothesis, new.audience, new.market_id, new.variants, new.primary_metric, new.min_sample_per_variant,
       new.starts_on, new.ends_on, new.stop_rule, new.budget_minor, new.currency, new.plan_hash)
     is distinct from (old.hypothesis, old.audience, old.market_id, old.variants, old.primary_metric, old.min_sample_per_variant,
       old.starts_on, old.ends_on, old.stop_rule, old.budget_minor, old.currency, old.plan_hash) then
    raise exception 'experiment plan is frozen after registration' using errcode = '42501';
  end if;
  if old.state in ('stopped','completed') then
    raise exception 'experiment is closed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger experiments_freeze_plan before update on experiments for each row execute function experiments_freeze_plan();

alter table competitors enable row level security;
alter table competitors force row level security;
create policy competitors_tenant on competitors using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
alter table research_opportunities enable row level security;
alter table research_opportunities force row level security;
create policy research_opportunities_tenant on research_opportunities using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
alter table experiments enable row level security;
alter table experiments force row level security;
create policy experiments_tenant on experiments using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
alter table experiment_results enable row level security;
alter table experiment_results force row level security;
create policy experiment_results_tenant on experiment_results using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());

grant select, insert, update on competitors, research_opportunities, experiments to app_runtime;
grant select, insert on experiment_results to app_runtime;
`;

/**
 * Consumer surveys and interview guides (SPEC §04 消費者洞察, SR-009, QA-15).
 * - questions are frozen once a survey opens (trigger), so every response answers the same version
 * - anonymous answers arrive only through submit_survey_response(): survey must be open and in its
 *   window; respondents confirm 18+ and consent; a daily-rotating submitter hash limits repeats
 * - each respondent gets a one-time withdrawal code (only its hash is stored); withdrawing wipes
 *   the answers and removes them from every report
 * - reports are aggregated by the module with a minimum group size (small counts suppressed)
 */
const m0011_surveys = /* sql */ `
create table surveys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  key text not null check (key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  kind text not null check (kind in ('survey','interview')),
  template text not null,
  title text not null check (length(title) between 4 and 80),
  intro text not null default '',
  consent_version text not null,
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 40),
  target_responses int not null check (target_responses between 1 and 5000),
  min_group_size int not null default 5 check (min_group_size between 3 and 50),
  market_id text not null references markets(id),
  state text not null default 'draft' check (state in ('draft','open','closed')),
  opens_at timestamptz,
  closes_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, key),
  check (state = 'draft' or (opens_at is not null and closes_at is not null and closes_at > opens_at))
);

create table survey_responses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  survey_id uuid not null references surveys(id),
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  consent_version text not null,
  submitter_hash text,
  withdraw_hash text unique,
  participant_code text,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  check (withdrawn_at is null or answers = '{}'::jsonb)
);
create index survey_responses_survey on survey_responses(survey_id, withdrawn_at);
create index survey_responses_submitter on survey_responses(submitter_hash, created_at);

create or replace function surveys_freeze() returns trigger language plpgsql as $$
begin
  if old.state <> 'draft' and (new.questions, new.consent_version, new.min_group_size) is distinct from (old.questions, old.consent_version, old.min_group_size) then
    raise exception 'survey questions are frozen once opened' using errcode = '42501';
  end if;
  if old.state = 'closed' and new.state <> 'closed' then
    raise exception 'a closed survey cannot reopen' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger surveys_freeze before update on surveys for each row execute function surveys_freeze();

alter table surveys enable row level security;
alter table surveys force row level security;
create policy surveys_tenant on surveys using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy surveys_public on surveys for select using (
  state = 'open' and kind = 'survey' and now() between opens_at and closes_at
  and exists (select 1 from tenants t where t.id = surveys.tenant_id and t.status = 'active'));
alter table survey_responses enable row level security;
alter table survey_responses force row level security;
create policy survey_responses_tenant on survey_responses using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());

grant select, insert, update on surveys to app_runtime;
grant select (id, tenant_id, survey_id, answers, consent_version, participant_code, withdrawn_at, created_at) on survey_responses to app_runtime;
grant insert on survey_responses to app_runtime;

create or replace function submit_survey_response(p_survey uuid, p_answers jsonb, p_consent_version text, p_submitter text, p_withdraw_hash text)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare s record; v_id uuid;
begin
  select id, tenant_id, consent_version into s from surveys
   where id = p_survey and state = 'open' and kind = 'survey' and now() between opens_at and closes_at;
  if s.id is null then raise exception 'survey not open' using errcode = 'P0002'; end if;
  if p_consent_version is distinct from s.consent_version then raise exception 'consent version mismatch' using errcode = '22023'; end if;
  if length(coalesce(p_submitter, '')) < 16 or length(coalesce(p_withdraw_hash, '')) <> 64 then raise exception 'bad submitter' using errcode = '22023'; end if;
  if (select count(*) from survey_responses where survey_id = p_survey and submitter_hash = p_submitter) >= 1 then
    raise exception 'already answered' using errcode = 'P0001';
  end if;
  insert into survey_responses (tenant_id, survey_id, answers, consent_version, submitter_hash, withdraw_hash)
  values (s.tenant_id, p_survey, p_answers, p_consent_version, p_submitter, p_withdraw_hash) returning id into v_id;
  return v_id;
end $$;
revoke all on function submit_survey_response(uuid, jsonb, text, text, text) from public;
grant execute on function submit_survey_response(uuid, jsonb, text, text, text) to app_runtime;

create or replace function withdraw_survey_response(p_withdraw_hash text)
returns boolean language plpgsql volatile security definer set search_path = public as $$
begin
  update survey_responses set answers = '{}'::jsonb, withdrawn_at = now(), submitter_hash = null
   where withdraw_hash = p_withdraw_hash and withdrawn_at is null;
  return found;
end $$;
revoke all on function withdraw_survey_response(text) from public;
grant execute on function withdraw_survey_response(text) to app_runtime;
`;

/**
 * Outbox dispatcher (SPEC §21): at-least-once delivery, exponential backoff, DLQ, manual replay, inbox de-dup.
 * - outbox gains the delivery bookkeeping; `state = 'dead'` is the dead-letter queue
 * - inbox: one row per (consumer, event) — a consumer never handles the same event twice, even when the
 *   event is retried or replayed. System table: the runtime role has no grant and no policy (fail closed).
 */
const m0012_outbox_dispatch = `
alter table outbox add column next_attempt_at timestamptz not null default now();
alter table outbox add column locked_until timestamptz;
alter table outbox add column last_error text check (last_error is null or length(last_error) <= 500);
alter table outbox add column sent_at timestamptz;
alter table outbox add column dead_at timestamptz;
alter table outbox add column replay_count int not null default 0;
alter table outbox add constraint outbox_attempt_nonneg check (coalesce(attempt >= 0, false));
create index outbox_due on outbox (next_attempt_at) where state = 'pending';
create index outbox_aggregate on outbox (aggregate_id, type, version);

create table inbox (
  consumer text not null check (length(consumer) between 1 and 80),
  event_id uuid not null,
  processed_at timestamptz not null default now(),
  primary key (consumer, event_id)
);
alter table inbox enable row level security;
alter table inbox force row level security;

insert into permissions (permission_key, description)
  select 'outbox:manage', '檢視事件投遞與重送失敗事件' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select 'owner', 'outbox:manage' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

/**
 * Vault references (SPEC §17/§22): a tenant credential reference must name the row's own tenant, so a
 * reference cannot be pointed at another tenant's secret even by a buggy write. The local Vault also binds
 * the ciphertext to the reference (AES-GCM AAD); this is the database half of that rule.
 */
const m0013_vault_refs = `
alter table affiliate_accounts drop constraint if exists affiliate_accounts_credential_ref_check;
alter table affiliate_accounts add constraint affiliate_accounts_credential_ref_tenant check (
  credential_ref is null or coalesce(credential_ref ~ ('^vault://t/' || tenant_id::text || '/[a-z0-9][a-z0-9_-]{0,62}/[a-z0-9][a-z0-9_-]{0,62}$'), false));
`;

/**
 * Evidence for buyers (SPEC §06 P2, §19 review_evidence, QA-14):
 * - refurbished_offers: refurbished / used / open-box offers, kept apart from `offers` so a refurbished price can
 *   never become a product's "lowest new price" anywhere else. Unknown warranty = NULL, never 0.
 * - durability_evidence: warranty, repairability, spare parts … each with a source and an as-of date.
 * - review_evidence: aggregates only (sample, rating, aspect counts). No review text is stored. A summary is shown
 *   only when the source's review licence is `licensed`, the row is verified and the market flag allows it.
 */
const m0014_evidence = `
alter table product_sources add column review_license text not null default 'none'
  check (review_license in ('none','pending','licensed','revoked'));

create table refurbished_offers (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references product_variants(id),
  market_id text not null references markets(id),
  merchant_name text not null,
  condition text not null check (condition in ('refurbished','used','open_box')),
  grade text check (grade is null or grade in ('A','B','C')),
  refurbisher text not null check (refurbisher in ('original','third_party','seller','unknown')),
  warranty_months int check (warranty_months is null or warranty_months between 0 and 120),
  price_minor bigint not null check (price_minor >= 0),
  currency char(3) not null,
  source_id uuid not null references product_sources(id),
  observed_at timestamptz not null,
  valid_until timestamptz not null,
  check (coalesce(valid_until > observed_at, false))
);
create index refurbished_offers_variant on refurbished_offers(variant_id, market_id, valid_until);

create table durability_evidence (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references product_variants(id),
  kind text not null check (kind in ('warranty_official','repairability_score','spare_parts_years','battery_replaceable')),
  value_num numeric,
  value_text text check (value_text is null or length(value_text) <= 120),
  unit text,
  source_id uuid not null references product_sources(id),
  as_of date not null,
  verified_at timestamptz,
  check (coalesce(value_num is not null or value_text is not null, false)),
  unique (variant_id, kind, source_id)
);

create table review_evidence (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references product_variants(id),
  market_id text not null references markets(id),
  source_id uuid not null references product_sources(id),
  sample_count int not null check (sample_count >= 0),
  rating_avg numeric(4,2),
  rating_scale int check (rating_scale is null or rating_scale in (5, 10, 100)),
  aspects jsonb not null default '[]' check (jsonb_typeof(aspects) = 'array'),
  summary_ref text,
  period_start date not null,
  period_end date not null,
  verified_at timestamptz,
  check (coalesce(period_end >= period_start, false)),
  check (rating_avg is null or coalesce(rating_scale is not null and rating_avg >= 0 and rating_avg <= rating_scale, false)),
  unique (variant_id, market_id, source_id, period_start)
);

grant select on refurbished_offers, durability_evidence, review_evidence to app_runtime;
`;

/**
 * Creator Sites (SPEC §07 Creator Sites, §19 sites, §20 GET /sites/{slug}) — first slice: one brand page per site.
 * - The creator edits draft fields; publishing copies them into `published` (a snapshot with its own version).
 *   Anonymous readers only ever see the snapshot, so a half-edited draft never leaks.
 * - Text only: no HTML, scripts, iframes or links in creator text (UGC isolation). Theme is a fixed preset.
 * - Picks are read through a narrow SECURITY DEFINER function that returns only the creator's own active links,
 *   so the buy button always uses the creator's affiliate link (never swapped for ours).
 * - The platform can suspend a site; a suspended or non-active tenant shows nothing.
 * Custom domains (site_domains, DNS ownership) come later.
 */
const m0015_sites = `
create table sites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  status text not null default 'draft' check (status in ('draft','published','suspended','archived')),
  title text not null check (length(title) between 1 and 60),
  tagline text not null default '' check (length(tagline) <= 140),
  about text not null default '' check (length(about) <= 1200),
  theme text not null default 'forest' check (theme in ('forest','gold','slate')),
  seo_description text not null default '' check (length(seo_description) <= 160),
  published jsonb,
  published_version int not null default 0 check (published_version >= 0),
  published_at timestamptz,
  suspended_reason text check (suspended_reason is null or length(suspended_reason) <= 300),
  updated_at timestamptz not null default now(),
  check (coalesce(status <> 'published' or (published is not null and published_version > 0), false)),
  check (coalesce(status <> 'suspended' or suspended_reason is not null, false))
);
create unique index sites_tenant on sites(tenant_id);
alter table sites enable row level security;
alter table sites force row level security;
create policy sites_tenant on sites using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy sites_public on sites for select using (
  status = 'published' and exists (select 1 from tenants t where t.id = sites.tenant_id and t.status = 'active'));
grant select, insert on sites to app_runtime;
grant update (title, tagline, about, theme, seo_description, status, published, published_version, published_at, updated_at) on sites to app_runtime;

-- the runtime role may publish or take down its own site, but only the platform (owner connection) suspends or lifts a suspension
create or replace function sites_guard() returns trigger language plpgsql as $$
begin
  if current_user = 'app_runtime' then
    if old.status = 'suspended' and new.status <> 'suspended' then raise exception 'site is suspended by the platform' using errcode = '42501'; end if;
    if new.status = 'suspended' and old.status <> 'suspended' then raise exception 'only the platform can suspend a site' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
create trigger sites_guard before update on sites for each row execute function sites_guard();

-- public picks of a published site: the creator's reviewed/featured recommendations and the creator's own active link
create or replace function public_site_picks(p_slug text)
returns table(variant_id uuid, link_id uuid, offer_id uuid, editorial_note text, featured boolean, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.variant_id, l.id, l.offer_id, r.editorial_note, r.status = 'featured', r.updated_at
    from sites s join tenants t on t.id = s.tenant_id
    join tenant_recommendations r on r.tenant_id = s.tenant_id
    left join affiliate_links l on l.id = r.link_id and l.tenant_id = s.tenant_id and l.status = 'active'
   where s.slug = p_slug and s.status = 'published' and t.status = 'active'
     and r.status in ('reviewed','featured')
   order by r.status = 'featured' desc, r.updated_at desc, r.variant_id
   limit 48
$$;
revoke all on function public_site_picks(text) from public;
grant execute on function public_site_picks(text) to app_runtime;
`;

/**
 * Page Builder, first step (SPEC §07 Creator Sites, §28 Page Builder): the home page of a creator site is an ordered
 * list of blocks (picks / articles / about / product). The app validates blocks against a fixed schema (no HTML,
 * scripts or iframes); the DB caps the size. Every publish is kept in site_versions so an earlier version can be
 * restored into the draft. site:moderate lets the platform desk suspend / lift sites.
 */
const m0016_site_blocks = `
alter table sites add column blocks jsonb not null default '[{"type":"picks"},{"type":"articles"},{"type":"about"}]'
  check (jsonb_typeof(blocks) = 'array' and jsonb_array_length(blocks) between 1 and 12 and length(blocks::text) <= 8000);
grant update (blocks) on sites to app_runtime;

create table site_versions (
  site_id uuid not null references sites(id),
  tenant_id uuid not null references tenants(id),
  version int not null check (version >= 1),
  snapshot jsonb not null,
  published_by uuid,
  published_at timestamptz not null default now(),
  primary key (site_id, version)
);
alter table site_versions enable row level security;
alter table site_versions force row level security;
create policy site_versions_tenant on site_versions using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
grant select, insert on site_versions to app_runtime;

insert into site_versions (site_id, tenant_id, version, snapshot, published_at)
  select id, tenant_id, published_version, published, coalesce(published_at, now()) from sites where published is not null and published_version > 0
  on conflict do nothing;

insert into permissions (permission_key, description)
  select 'site:moderate', '平台站點治理（暫停／恢復品牌站）' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select 'owner', 'site:moderate' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

/**
 * Data retention (SPEC §19 資料保存: raw analytics ~90 days, security logs 90–180 days, long-term aggregates
 * de-identified; deletion ledger is never purged).
 * - retention_policies: one row per data class with hard min/max bounds the desk cannot cross.
 * - event_daily_counts: before raw events are purged they are rolled up per tenant/day/type/link/market — no
 *   session pseudonym or placement — so affiliate reports keep their click totals.
 * - retention_runs: what each run deleted (counts only).
 * Platform tables: the runtime role gets no access; only event_daily_counts is tenant-readable (RLS).
 */
const m0017_retention = `
create table retention_policies (
  key text primary key check (key ~ '^[a-z_]{3,40}$'),
  days int not null,
  min_days int not null,
  max_days int not null,
  enabled boolean not null default true,
  description text not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (coalesce(min_days >= 1 and min_days <= days and days <= max_days, false))
);
insert into retention_policies (key, days, min_days, max_days, description) values
  ('events_raw', 90, 30, 400, '分析原始事件（刪除前先彙總為每日計數）'),
  ('audit_general', 180, 90, 730, '一般稽核紀錄（隱私、站點治理與清理紀錄不在此範圍）'),
  ('outbox_sent', 30, 7, 365, '已送出的系統事件（等待中與失敗佇列不清）'),
  ('inbox_orphaned', 30, 7, 365, '對應事件已清除的去重紀錄'),
  ('preview_tokens', 7, 1, 90, '過期或撤銷的草稿預覽連結'),
  ('comments_rejected', 90, 30, 365, '已拒絕的讀者留言')
on conflict (key) do nothing;

create table event_daily_counts (
  tenant_id uuid references tenants(id),
  day date not null,
  type text not null,
  link_id uuid,
  market text,
  n int not null check (n > 0)
);
create unique index event_daily_counts_key on event_daily_counts
  (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), day, type, coalesce(link_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(market, ''));
alter table event_daily_counts enable row level security;
alter table event_daily_counts force row level security;
create policy event_daily_counts_tenant on event_daily_counts using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
grant select on event_daily_counts to app_runtime;

create table retention_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('cron','manual')),
  actor_id uuid,
  results jsonb not null,
  ran_at timestamptz not null default now()
);

insert into permissions (permission_key, description)
  select 'retention:manage', '資料保存期限與清理' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select 'owner', 'retention:manage' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

/**
 * Site review (SPEC §07: 網站 draft → verified → published). A creator's first publication needs platform approval,
 * bound to the sha-256 of the submitted draft; editing after approval means submitting again. Once verified, later
 * updates publish normally (the platform can still suspend). Sites published before this migration count as verified.
 */
const m0018_site_review = `
alter table sites add column review_state text not null default 'none' check (review_state in ('none','pending','approved','rejected'));
alter table sites add column review_hash text check (review_hash is null or review_hash ~ '^[0-9a-f]{64}$');
alter table sites add column review_requested_at timestamptz;
alter table sites add column review_note text check (review_note is null or length(review_note) <= 300);
alter table sites add column verified_hash text check (verified_hash is null or verified_hash ~ '^[0-9a-f]{64}$');
alter table sites add column verified_at timestamptz;
alter table sites add column verified_by uuid;
update sites set verified_at = coalesce(published_at, now()), review_state = 'approved' where published_version > 0;
grant update (review_state, review_hash, review_requested_at) on sites to app_runtime;

create or replace function sites_guard() returns trigger language plpgsql as $$
begin
  if current_user = 'app_runtime' then
    if old.status = 'suspended' and new.status <> 'suspended' then raise exception 'site is suspended by the platform' using errcode = '42501'; end if;
    if new.status = 'suspended' and old.status <> 'suspended' then raise exception 'only the platform can suspend a site' using errcode = '42501'; end if;
    if new.review_state in ('approved','rejected') and new.review_state is distinct from old.review_state then
      raise exception 'only the platform reviews sites' using errcode = '42501'; end if;
    if new.status = 'published' and old.status <> 'published' and new.verified_at is null then
      raise exception 'site has not been verified by the platform' using errcode = '42501'; end if;
  end if;
  return new;
end $$;
`;

/**
 * Academy, first step (SPEC §07/§28: Academy 教學). Lessons are ordinary articles (same draft → review → approved-hash →
 * publish workflow) on the `academy` channel, so they never appear in the journal, search, RSS or sitemap.
 * - academy_courses / academy_lessons: ordered lessons per course; readers see published courses and published lessons only.
 * - academy_progress: a signed-in creator ticks lessons off for themself in their workspace. Readers are not tracked.
 */
const m0019_academy = `
alter table articles add column channel text not null default 'journal' check (channel in ('journal','academy'));
create index articles_channel on articles(channel, status);

create table academy_courses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  title text not null check (length(title) between 1 and 60),
  summary text not null default '' check (length(summary) <= 300),
  sort int not null default 0,
  status text not null default 'draft' check (status in ('draft','published')),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
alter table academy_courses enable row level security;
alter table academy_courses force row level security;
create policy academy_courses_tenant on academy_courses using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
-- the Academy is the platform's: only courses of an active official tenant are public
create policy academy_courses_public on academy_courses for select using (
  status = 'published' and exists (select 1 from tenants t where t.id = academy_courses.tenant_id and t.status = 'active' and t.kind = 'official'));

create table academy_lessons (
  course_id uuid not null,
  tenant_id uuid not null,
  article_id uuid not null unique,
  sort int not null default 0,
  primary key (course_id, article_id),
  foreign key (tenant_id, course_id) references academy_courses(tenant_id, id),
  foreign key (tenant_id, article_id) references articles(tenant_id, id)
);
alter table academy_lessons enable row level security;
alter table academy_lessons force row level security;
create policy academy_lessons_tenant on academy_lessons using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
create policy academy_lessons_public on academy_lessons for select using (
  exists (select 1 from academy_courses c where c.id = academy_lessons.course_id and c.status = 'published'));

create table academy_progress (
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  article_id uuid not null,
  completed_at timestamptz not null default now(),
  primary key (tenant_id, user_id, article_id)
);
alter table academy_progress enable row level security;
alter table academy_progress force row level security;
create policy academy_progress_self on academy_progress
  using (tenant_id = app_tenant_id() and user_id = app_user_id()) with check (tenant_id = app_tenant_id() and user_id = app_user_id());

grant select, insert, update on academy_courses to app_runtime;
grant select, insert, update, delete on academy_lessons to app_runtime;
grant select, insert, delete on academy_progress to app_runtime;

insert into permissions (permission_key, description)
  select 'academy:manage', '管理學院課程' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select 'owner', 'academy:manage' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

/**
 * Scheduled site publishing + vault key age (Page Builder follow-up).
 * - sites.scheduled_publish_at / scheduled_hash: the creator schedules the current draft; the cron publishes it only if
 *   the draft is unchanged (same hash) and the site may still publish (verified, not suspended). Otherwise the schedule
 *   is dropped with a note the creator sees.
 * - vault_key_versions: first time each key version was seen, so the desk can remind about rotation.
 */
const m0020_site_schedule = `
alter table sites add column scheduled_publish_at timestamptz;
alter table sites add column scheduled_hash text check (scheduled_hash is null or scheduled_hash ~ '^[0-9a-f]{64}$');
alter table sites add column schedule_note text check (schedule_note is null or length(schedule_note) <= 200);
alter table sites add constraint sites_schedule_pair check (coalesce((scheduled_publish_at is null) = (scheduled_hash is null), false));
create index sites_scheduled on sites(scheduled_publish_at) where scheduled_publish_at is not null;
grant update (scheduled_publish_at, scheduled_hash, schedule_note) on sites to app_runtime;

create table vault_key_versions (
  driver text not null,
  version int not null check (version >= 1),
  first_seen_at timestamptz not null default now(),
  primary key (driver, version)
);
`;

/**
 * In-app notifications — the first outbox subscriber (SPEC §21 events). The `notifications` consumer turns site events
 * into one notice per workspace. `event_id` is unique, so a retried or replayed event can never notify twice (on top of
 * the inbox de-dup). Notices hold a short summary and an internal link — no personal data. Read notices are purged by
 * the retention job (policy `notifications_read`).
 */
const m0021_notifications = `
create table notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  event_id uuid not null unique,
  kind text not null check (kind ~ '^[a-z][a-z_.]{2,60}$'),
  title text not null check (length(title) between 1 and 80),
  body text not null default '' check (length(body) <= 300),
  link text check (link is null or coalesce(link ~ '^/[A-Za-z0-9/_?=&%.-]*$', false)),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_unread on notifications(tenant_id, created_at desc) where read_at is null;
alter table notifications enable row level security;
alter table notifications force row level security;
create policy notifications_tenant on notifications using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
grant select on notifications to app_runtime;
grant update (read_at) on notifications to app_runtime;

insert into retention_policies (key, days, min_days, max_days, description) values
  ('notifications_read', 90, 30, 365, '已讀的站內通知')
on conflict (key) do nothing;
`;

/**
 * More notifications (content workflow, official recommendation, Academy). One platform event can notify several
 * workspaces (e.g. a new Academy course for every creator), so uniqueness moves from event_id to (tenant_id, event_id).
 */
const m0022_notify_more = `
alter table notifications drop constraint notifications_event_id_key;
alter table notifications add constraint notifications_tenant_event unique (tenant_id, event_id);
`;

/**
 * Academy quizzes and completion (Academy follow-up). Quiz questions/answers live in the approved lesson content;
 * attempts and certificates are the signed-in user's own rows in their own workspace (RLS). A certificate is shown
 * on a brand site only when its owner opts in, through a narrow SECURITY DEFINER function (course titles only).
 */
const m0023_academy_quiz = `
create table academy_quiz_attempts (
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  article_id uuid not null,
  version int not null check (version >= 1),
  correct int not null check (correct >= 0),
  total int not null check (total between 1 and 3),
  passed boolean not null,
  attempted_at timestamptz not null default now(),
  check (coalesce(correct <= total, false)),
  primary key (tenant_id, user_id, article_id)
);
alter table academy_quiz_attempts enable row level security;
alter table academy_quiz_attempts force row level security;
create policy academy_quiz_attempts_self on academy_quiz_attempts
  using (tenant_id = app_tenant_id() and user_id = app_user_id()) with check (tenant_id = app_tenant_id() and user_id = app_user_id());
grant select, insert, update, delete on academy_quiz_attempts to app_runtime;

create table academy_certificates (
  tenant_id uuid not null references tenants(id),
  user_id uuid not null references users(id),
  course_id uuid not null references academy_courses(id),
  issued_at timestamptz not null default now(),
  show_on_site boolean not null default false,
  primary key (tenant_id, user_id, course_id)
);
alter table academy_certificates enable row level security;
alter table academy_certificates force row level security;
create policy academy_certificates_self on academy_certificates
  using (tenant_id = app_tenant_id() and user_id = app_user_id()) with check (tenant_id = app_tenant_id() and user_id = app_user_id());
grant select, insert on academy_certificates to app_runtime;
grant update (show_on_site) on academy_certificates to app_runtime;

-- courses a published brand site chose to show (titles only; no names, dates of individuals or scores)
create or replace function public_site_certificates(p_slug text)
returns table(course_slug text, course_title text) language sql stable security definer set search_path = public as $$
  select distinct c.slug, c.title
    from sites s join tenants t on t.id = s.tenant_id and t.status = 'active'
    join academy_certificates ac on ac.tenant_id = s.tenant_id and ac.show_on_site
    join academy_courses c on c.id = ac.course_id and c.status = 'published'
   where s.slug = p_slug and s.status = 'published'
   order by c.title
$$;
revoke all on function public_site_certificates(text) from public;
grant execute on function public_site_certificates(text) to app_runtime;
`;

/**
 * Studio, first step (SPEC §09, §17 social_accounts, QA-05 / AC-06): social posts from published articles, approval bound
 * to a content hash, UTC scheduling with an IANA zone, one delivery row per channel with its own state, external ID,
 * error and retries, and an idempotency key so a retry never posts twice. Only a MOCK channel exists: nothing is
 * sent to a real platform; real OAuth is blocked on platform approval.
 * - mock_channel_posts plays the fake platform's own store (what it "received"), keyed by the idempotency key.
 */
const m0024_studio = `
create table social_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  provider text not null check (provider in ('mock')),
  display_name text not null check (length(display_name) between 1 and 60),
  credential_ref text,
  settings jsonb not null default '{}',
  state text not null default 'active' check (state in ('active','reauth_required','revoked')),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (credential_ref is null or coalesce(credential_ref ~ ('^vault://t/' || tenant_id::text || '/social/[a-z0-9][a-z0-9_-]{0,62}$'), false))
);
create table social_posts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  article_id uuid not null,
  article_version int not null,
  status text not null default 'draft' check (status in ('draft','approved','scheduled','cancelled','done')),
  version int not null default 1,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  approved_hash text check (approved_hash is null or approved_hash ~ '^[0-9a-f]{64}$'),
  approved_by uuid,
  scheduled_at timestamptz,
  timezone text not null default 'Asia/Taipei',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, article_id) references articles(tenant_id, id),
  check (coalesce(status <> 'scheduled' or (scheduled_at is not null and approved_hash = content_hash), false))
);
create table social_targets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  post_id uuid not null,
  account_id uuid not null,
  text text not null check (length(text) between 1 and 2000),
  state text not null default 'draft' check (state in ('draft','scheduled','queued','publishing','published','retry_wait','failed','cancelled')),
  idempotency_key uuid not null unique default gen_random_uuid(),
  external_id text,
  attempt int not null default 0 check (attempt >= 0),
  next_attempt_at timestamptz,
  outcome_unknown boolean not null default false,
  last_error text check (last_error is null or length(last_error) <= 300),
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (post_id, account_id),
  foreign key (tenant_id, post_id) references social_posts(tenant_id, id),
  foreign key (tenant_id, account_id) references social_accounts(tenant_id, id)
);
create index social_targets_due on social_targets(state, next_attempt_at);
do $$
declare t text;
begin
  foreach t in array array['social_accounts','social_posts','social_targets'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;
grant select, insert on social_accounts, social_posts, social_targets to app_runtime;
grant update (display_name, state, settings) on social_accounts to app_runtime;
grant update (status, version, content_hash, approved_hash, approved_by, scheduled_at, timezone, updated_at) on social_posts to app_runtime;
grant update (text, state, updated_at) on social_targets to app_runtime;

create table mock_channel_posts (
  idempotency_key uuid primary key,
  account_id uuid not null,
  external_id text not null unique,
  text text not null,
  received_at timestamptz not null default now()
);

insert into retention_policies (key, days, min_days, max_days, description) values
  ('mock_channel_posts', 30, 7, 365, '模擬渠道收到的貼文（開發用假平台）')
on conflict (key) do nothing;

insert into permissions (permission_key, description)
  select * from (values ('social:edit', '編輯社群貼文'), ('social:publish', '核准與排程社群貼文')) v(k, d)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select r, p from (values ('owner','social:edit'), ('owner','social:publish'), ('editor','social:edit')) v(r, p)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

const m0025_studio_more = `
-- Studio, second step: a post whose article got a new version is held for re-approval (fixed template text only),
-- a failed channel can be retried on its own (same idempotency key), mock credentials live in the Vault.
alter table social_posts add column hold_reason text check (hold_reason is null or char_length(hold_reason) <= 200);
grant update (credential_ref) on social_accounts to app_runtime;
grant update (hold_reason, article_version) on social_posts to app_runtime;
grant update (attempt, last_error, next_attempt_at) on social_targets to app_runtime;
`;

const m0026_copy_studio = `
-- Copy Studio, first phase (Owner 2026-11-29): drafts with insert-only version history, the workspace's brand voice
-- and private knowledge base, an AI usage ledger (points + cost when known), and plan entitlements as data
-- (no payments: Billing is P6). Every private table is tenant-scoped with FORCE RLS.
create table plan_entitlements (
  plan text not null check (plan in ('free','plus','pro','business')),
  key text not null check (key ~ '^[a-z][a-z0-9_.]{2,60}$'),
  value int not null check (value >= 0), -- 0 = off; for limits, the monthly amount
  primary key (plan, key)
);
insert into plan_entitlements (plan, key, value) values
  ('free','copy.editor',1),('plus','copy.editor',1),('pro','copy.editor',1),('business','copy.editor',1),
  ('free','copy.ai_points_monthly',50),('plus','copy.ai_points_monthly',300),('pro','copy.ai_points_monthly',1500),('business','copy.ai_points_monthly',5000),
  ('free','copy.convert_monthly',5),('plus','copy.convert_monthly',100000),('pro','copy.convert_monthly',100000),('business','copy.convert_monthly',100000),
  ('free','copy.templates_tier',1),('plus','copy.templates_tier',2),('pro','copy.templates_tier',3),('business','copy.templates_tier',3),
  ('free','copy.knowledge_items',10),('plus','copy.knowledge_items',100),('pro','copy.knowledge_items',1000),('business','copy.knowledge_items',5000),
  ('free','copy.ab_testing',0),('plus','copy.ab_testing',0),('pro','copy.ab_testing',1),('business','copy.ab_testing',1),
  ('free','copy.custom_skills',0),('plus','copy.custom_skills',0),('pro','copy.custom_skills',1),('business','copy.custom_skills',1),
  ('free','copy.agents',0),('plus','copy.agents',1),('pro','copy.agents',2),('business','copy.agents',2);

-- which plan a workspace is on; synthetic until Billing exists (no money moves)
create table tenant_plans (
  tenant_id uuid primary key references tenants(id),
  plan text not null default 'free' check (plan in ('free','plus','pro','business')),
  source text not null default 'synthetic' check (source in ('synthetic','billing')),
  updated_at timestamptz not null default now()
);

create table copy_brand_profiles (
  tenant_id uuid primary key references tenants(id),
  voice text not null default '' check (char_length(voice) <= 500),
  audience text not null default '' check (char_length(audience) <= 300),
  positioning text not null default '' check (char_length(positioning) <= 300),
  preferred_terms text[] not null default '{}' check (cardinality(preferred_terms) <= 50),
  banned_terms text[] not null default '{}' check (cardinality(banned_terms) <= 50),
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);

create table copy_knowledge (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  kind text not null check (kind in ('example','product_note','fact')),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 4000),
  source_label text check (source_label is null or char_length(source_label) <= 120),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
-- a "fact" is something the AI may cite as a number or claim, so it must say where it came from
alter table copy_knowledge add constraint copy_knowledge_fact_source check (kind <> 'fact' or coalesce(char_length(source_label) > 0, false));

create table copy_drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  kind text not null check (kind in ('product','blog','social','video','ad','newsletter')),
  platform text check (platform is null or platform ~ '^[a-z_]{1,20}$'),
  title text not null check (char_length(title) between 1 and 120),
  status text not null default 'draft' check (status in ('draft','approved','archived')),
  current_version int not null default 1 check (current_version > 0),
  approved_version int,
  approved_hash text,
  product_id uuid references products(id),
  parent_id uuid,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, parent_id) references copy_drafts(tenant_id, id),
  check (status <> 'approved' or (approved_version is not null and approved_hash is not null))
);

create table copy_versions (
  tenant_id uuid not null,
  draft_id uuid not null,
  version int not null check (version > 0),
  body text not null check (char_length(body) <= 20000),
  content_hash text not null,
  origin text not null check (origin ~ '^(human|restore|ai:[a-z_]{2,20})$'),
  ai_provider text check (ai_provider is null or char_length(ai_provider) <= 80),
  note text check (note is null or char_length(note) <= 200),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  primary key (draft_id, version),
  foreign key (tenant_id, draft_id) references copy_drafts(tenant_id, id)
);

-- AI usage ledger: one row per AI operation. points count against the monthly allowance; cost is null when unknown (never 0 by guess)
create table copy_ai_usage (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  op text not null check (op ~ '^[a-z_]{2,20}$'),
  provider text not null check (char_length(provider) between 1 and 80),
  points int not null check (points >= 0),
  input_tokens int check (input_tokens is null or input_tokens >= 0),
  output_tokens int check (output_tokens is null or output_tokens >= 0),
  cost_usd_micros bigint check (cost_usd_micros is null or cost_usd_micros >= 0),
  draft_id uuid,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index copy_ai_usage_month on copy_ai_usage (tenant_id, created_at);
create index copy_drafts_recent on copy_drafts (tenant_id, updated_at desc);

do $$
declare t text;
begin
  foreach t in array array['copy_brand_profiles','copy_knowledge','copy_drafts','copy_versions','copy_ai_usage','tenant_plans'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;
grant select on plan_entitlements to app_runtime;
grant select on tenant_plans to app_runtime; -- the plan is set by the platform (Billing later), never by the workspace
grant select, insert on copy_brand_profiles, copy_knowledge, copy_drafts, copy_versions, copy_ai_usage to app_runtime;
grant update (voice, audience, positioning, preferred_terms, banned_terms, updated_by, updated_at) on copy_brand_profiles to app_runtime;
grant delete on copy_knowledge to app_runtime;
grant update (title, status, current_version, approved_version, approved_hash, updated_at) on copy_drafts to app_runtime;
-- copy_versions and copy_ai_usage are append-only for the runtime role

insert into retention_policies (key, days, min_days, max_days, description) values
  ('copy_ai_usage', 400, 365, 730, 'Copy Studio AI 使用紀錄（點數與成本）')
on conflict (key) do nothing;

insert into permissions (permission_key, description)
  select * from (values ('copy:edit', '撰寫文案草稿與使用 AI 輔助'), ('copy:approve', '核准文案'), ('copy:brand', '管理品牌語氣與知識庫')) v(k, d)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select r, p from (values ('owner','copy:edit'), ('owner','copy:approve'), ('owner','copy:brand'), ('editor','copy:edit')) v(r, p)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

const m0027_product_radar = `
-- Product Radar & Affiliate Hub (Addendum V1.2.1, PR-002..PR-004A). Provider registry and policy gate are platform data
-- (the runtime can only read them); every capability is authorised on its own and nothing real is enabled: only the mock
-- provider can search, and mock rows can never become links, public offers or commission. Discovered offers live in
-- pr_offers, separate from the price-comparison offers table, so research data never becomes a public "lowest price".
create table pr_providers (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{2,40}$'),
  name text not null,
  market text not null check (market in ('TW','CN','GLOBAL','TRAVEL')),
  kind text not null check (kind in ('affiliate_network','marketplace','travel','mock')),
  official_url text check (official_url is null or official_url ~ '^https://'),
  eligibility text not null default 'UNKNOWN' check (eligibility in ('UNKNOWN','PENDING','VERIFIED','DENIED','EXPIRED')),
  eligibility_note text not null default '' check (char_length(eligibility_note) <= 300),
  enabled boolean not null default false,
  emergency_disabled boolean not null default false,
  policy_version text not null default 'v0',
  checked_at date,
  sort int not null default 0,
  check (kind <> 'mock' or eligibility = 'VERIFIED')
);
create table pr_capabilities (
  provider_code text not null references pr_providers(code),
  capability text not null check (capability in ('search','get_offer','create_link','import_feed','fetch_conversions','manual_csv')),
  status text not null default 'auth_required' check (status in ('unsupported','auth_required','enabled')),
  evidence_url text check (evidence_url is null or evidence_url ~ '^https://'),
  checked_at date,
  primary key (provider_code, capability)
);
-- a mock provider may never create links or report conversions
create or replace function pr_mock_guard() returns trigger language plpgsql as $f$
begin
  if new.status = 'enabled' and new.capability in ('create_link','fetch_conversions')
     and exists (select 1 from pr_providers p where p.code = new.provider_code and p.kind = 'mock') then
    raise exception 'a mock provider cannot create links or report conversions';
  end if;
  return new;
end $f$;
create trigger pr_capabilities_mock_guard before insert or update on pr_capabilities for each row execute function pr_mock_guard();

create table pr_provider_policies (
  provider_code text not null references pr_providers(code),
  version text not null,
  channel_rules text not null default '' check (char_length(channel_rules) <= 500),
  ai_use text not null default 'UNKNOWN' check (ai_use in ('UNKNOWN','ALLOWED','DENIED')),
  cross_tenant_reuse boolean not null default false,
  cache_ttl_hours int check (cache_ttl_hours is null or cache_ttl_hours between 1 and 8760),
  evidence_url text check (evidence_url is null or evidence_url ~ '^https://'),
  effective_at date,
  primary key (provider_code, version)
);

insert into pr_providers (code, name, market, kind, official_url, eligibility, eligibility_note, enabled, sort) values
  ('mock_tw', '模擬平台（合成資料）', 'TW', 'mock', null, 'VERIFIED', '開發與測試用的固定合成資料；不能轉鏈、不能公開、不計佣金。', true, 0),
  ('shopee_tw', '蝦皮分潤', 'TW', 'marketplace', 'https://shopee.tw/m/affiliateprogram', 'UNKNOWN', '官方計畫可申請；分潤 API 權限與文件須登入核實，不可混用賣家 API。先支援官方轉鏈與報表匯入。', false, 10),
  ('coupang_tw', '酷澎 Partners', 'TW', 'marketplace', 'https://partners.tw.coupang.com/', 'UNKNOWN', '官方台灣計畫存在；實名、媒體、提款與 API 權限待帳號核實。', false, 11),
  ('ichannels_tw', '通路王', 'TW', 'affiliate_network', 'https://www.ichannels.com.tw/', 'UNKNOWN', '個人帳戶與品牌計畫；Feed／API 待確認。', false, 12),
  ('affiliatesone_tw', '聯盟網', 'TW', 'affiliate_network', 'https://www.affiliates.one/', 'UNKNOWN', '品牌計畫逐一審核；報表和 API 待授權。', false, 13),
  ('momo_tw', 'momo 點點賺', 'TW', 'marketplace', 'https://www.momoshop.com.tw/', 'UNKNOWN', '候選；外站媒體、結算方式與素材授權待確認，不預設支援。', false, 14),
  ('taobao_cn', '淘寶聯盟', 'CN', 'marketplace', 'https://pub.alimama.com/', 'UNKNOWN', '境內淘客的台灣個人資格、媒體及提領未證實；海外物料 API 另行申請。', false, 20),
  ('jd_cn', '京東聯盟', 'CN', 'marketplace', 'https://union.jd.com/', 'UNKNOWN', '官方聯盟 API 存在；台灣個人實名、結算與網站資格未知。', false, 21),
  ('pdd_cn', '多多進寶', 'CN', 'marketplace', 'https://jinbao.pinduoduo.com/', 'UNKNOWN', '官方 CPS 計畫存在；台灣推廣者資格未知；手機註冊不代表提款通過。', false, 22),
  ('douyin_cn', '抖音精選聯盟', 'CN', 'marketplace', 'https://school.jinritemai.com/', 'UNKNOWN', '站內帶貨與站外合作分開；不能預設外站可導購。', false, 23),
  ('amazon_global', 'Amazon Associates', 'GLOBAL', 'marketplace', 'https://affiliate-program.amazon.com/creatorsapi/docs/', 'UNKNOWN', '各站點申請；Creators API 有近 30 天合資格銷售門檻；不使用已淘汰的 PA-API 5。', false, 30),
  ('awin_global', 'Awin', 'GLOBAL', 'affiliate_network', 'https://help.awin.com/developers', 'UNKNOWN', 'Publisher API 與授權 Feed；Feed Key 與 API Key 分離。', false, 31)
on conflict (code) do nothing;
insert into pr_capabilities (provider_code, capability, status)
  select p.code, c.cap,
         case when p.kind = 'mock' then (case when c.cap in ('search','get_offer','manual_csv') then 'enabled' else 'unsupported' end)
              when c.cap = 'manual_csv' then 'enabled'   -- the member pastes data exported from their own account
              else 'auth_required' end
    from pr_providers p cross join (values ('search'),('get_offer'),('create_link'),('import_feed'),('fetch_conversions'),('manual_csv')) c(cap)
on conflict do nothing;
insert into pr_provider_policies (provider_code, version, channel_rules, ai_use, cross_tenant_reuse, cache_ttl_hours, effective_at)
  select code, 'v0', '未取得官方條款前一律視為不可公開、不可再散布。', 'UNKNOWN', false, 24, date '2026-11-29' from pr_providers
on conflict do nothing;

create table product_research_seeds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  seed_code text not null check (seed_code ~ '^[A-Z0-9-]{3,40}$'),
  category text not null check (char_length(category) between 1 and 60),
  brand_candidates text[] not null default '{}',
  keywords_by_locale jsonb not null default '{}',
  spec_dimensions text[] not null default '{}',
  content_angles text[] not null default '{}',
  search_entries jsonb not null default '[]',
  status text not null default 'RESEARCH_PENDING' check (status in ('RESEARCH_PENDING','RESEARCHING','MATCHED','REJECTED')),
  source_type text not null default 'USER_CANDIDATE' check (source_type in ('EDITORIAL_CANDIDATE','USER_CANDIDATE')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, seed_code)
);

create table pr_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  provider_code text not null references pr_providers(code),
  file_hash text not null,
  mapping_version text not null,
  state text not null default 'completed' check (state in ('completed','rolled_back')),
  imported_count int not null default 0,
  rejected_count int not null default 0,
  duplicate_count int not null default 0,
  rejected jsonb not null default '[]',
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  rolled_back_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, provider_code, file_hash)
);

create table pr_offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  provider_code text not null references pr_providers(code),
  provider_item_id text not null check (provider_item_id ~ '^[A-Za-z0-9._:-]{1,80}$'),
  seed_id uuid,
  import_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  brand text check (brand is null or char_length(brand) <= 60),
  model text check (model is null or char_length(model) <= 80),
  market text not null check (market in ('TW','CN','GLOBAL','TRAVEL')),
  price_minor bigint check (price_minor is null or price_minor >= 0),
  currency char(3),
  price_observed_at timestamptz,
  stock_status text not null default 'unknown' check (stock_status in ('unknown','in_stock','out_of_stock')),
  commission_rate numeric(6,4) check (commission_rate is null or (commission_rate >= 0 and commission_rate <= 1)),
  commission_verified boolean not null default false,
  source_url text check (source_url is null or source_url ~ '^https://'),
  rights text not null default 'unknown' check (rights in ('unknown','synthetic','user_provided','licensed')),
  origin text not null check (origin in ('mock','csv')),
  synthetic boolean not null default false,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, provider_code, provider_item_id),
  foreign key (tenant_id, seed_id) references product_research_seeds(tenant_id, id),
  foreign key (tenant_id, import_id) references pr_imports(tenant_id, id),
  -- unknown is not zero: a price needs its currency and the time it was seen
  check ((price_minor is null) = (currency is null) and (price_minor is null or price_observed_at is not null)),
  check (commission_verified = false or commission_rate is not null),
  check ((origin = 'mock') = synthetic and (synthetic = false or rights = 'synthetic'))
);
create index pr_offers_tenant_fetched on pr_offers (tenant_id, fetched_at desc, id);

create table pr_search_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{8,80}$'),
  query_hash text not null,
  query jsonb not null,
  state text not null default 'queued' check (state in ('queued','running','partial_success','succeeded','failed','cancelled')),
  provider_errors jsonb not null default '[]',
  result_count int not null default 0,
  requested_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key)
);

do $$
declare t text;
begin
  foreach t in array array['product_research_seeds','pr_imports','pr_offers','pr_search_jobs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;
grant select on pr_providers, pr_capabilities, pr_provider_policies to app_runtime;
grant select, insert on product_research_seeds, pr_imports, pr_offers, pr_search_jobs to app_runtime;
grant update (status, updated_at) on product_research_seeds to app_runtime;
grant update (state, rolled_back_at, imported_count, duplicate_count) on pr_imports to app_runtime;
grant update (title, brand, model, price_minor, currency, price_observed_at, stock_status, commission_rate, source_url, fetched_at, expires_at, seed_id) on pr_offers to app_runtime;
grant delete on pr_offers to app_runtime;
grant update (state, provider_errors, result_count, finished_at) on pr_search_jobs to app_runtime;

insert into retention_policies (key, days, min_days, max_days, description) values
  ('pr_search_jobs', 90, 30, 365, 'Product Radar 搜尋任務紀錄')
on conflict (key) do nothing;

insert into permissions (permission_key, description)
  select * from (values ('radar:search', '商品探索搜尋'), ('radar:read', '檢視商品探索結果'), ('radar:write', '匯入與管理商品探索資料')) v(k, d)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select r, p from (values ('owner','radar:search'), ('owner','radar:read'), ('owner','radar:write'), ('editor','radar:search'), ('editor','radar:read')) v(r, p)
   where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

const m0028_radar_watchlists = `
-- Product Radar PR-007 + PR-UI-04: watchlists, the member's own evidence-backed factor inputs (demand, competition),
-- and stored opportunity scores (rubric version, factors, coverage). Scores are the creator's internal ranking only;
-- buyer-facing ordering never reads them.
create table pr_watchlists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null check (char_length(name) between 1 and 60),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create table pr_watchlist_items (
  tenant_id uuid not null,
  watchlist_id uuid not null,
  offer_id uuid not null,
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  note text not null default '' check (char_length(note) <= 500),
  added_by uuid not null references users(id),
  added_at timestamptz not null default now(),
  primary key (watchlist_id, offer_id),
  foreign key (tenant_id, watchlist_id) references pr_watchlists(tenant_id, id) on delete cascade,
  foreign key (tenant_id, offer_id) references pr_offers(tenant_id, id) on delete cascade
);
create table pr_score_inputs (
  tenant_id uuid not null,
  offer_id uuid not null,
  factor text not null check (factor in ('demand','competition')),
  value int not null check (value between 0 and 100),
  evidence text not null check (char_length(evidence) between 4 and 300),
  set_by uuid not null references users(id),
  set_at timestamptz not null default now(),
  primary key (offer_id, factor),
  foreign key (tenant_id, offer_id) references pr_offers(tenant_id, id) on delete cascade
);
create table pr_opportunity_scores (
  tenant_id uuid not null,
  offer_id uuid not null,
  rubric_version text not null,
  factors jsonb not null,
  coverage numeric(5,2) not null check (coverage between 0 and 100),
  score numeric(5,1) check (score is null or (score between 0 and 100)),
  reason text not null default '' check (char_length(reason) <= 500),
  calculated_at timestamptz not null default now(),
  primary key (offer_id, rubric_version),
  foreign key (tenant_id, offer_id) references pr_offers(tenant_id, id) on delete cascade,
  -- below 60% coverage there is no headline score, only "research candidate"
  check (coverage >= 60 or score is null)
);

do $$
declare t text;
begin
  foreach t in array array['pr_watchlists','pr_watchlist_items','pr_score_inputs','pr_opportunity_scores'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;
grant select, insert, delete on pr_watchlists, pr_watchlist_items, pr_score_inputs, pr_opportunity_scores to app_runtime;
grant update (name) on pr_watchlists to app_runtime;
grant update (tags, note) on pr_watchlist_items to app_runtime;
grant update (value, evidence, set_by, set_at) on pr_score_inputs to app_runtime;
grant update (factors, coverage, score, reason, calculated_at) on pr_opportunity_scores to app_runtime;
`;

const m0029_runtime_membership = `
-- Neon / managed Postgres: the owner is not a superuser, and since PG16 creating a role does not let the creator
-- SET ROLE to it. Grant app_runtime to the migrating owner so withTenant/withUser/withPublic can switch to it.
-- (A superuser, as in PGlite, needs nothing.)
do $$
begin
  if not (select rolsuper from pg_roles where rolname = current_user) then
    begin
      execute format('grant app_runtime to %I with set true, inherit false', current_user);
    exception when others then
      execute format('grant app_runtime to %I', current_user);
    end;
  end if;
end $$;
`;

const m0030_social_from_copy = `
-- Copy Studio item 19: a social post's source is EITHER a published journal article OR an approved Copy Studio draft,
-- never both. A copy-based post is bound to the approved copy version; the runner holds it if that changes.
alter table social_posts alter column article_id drop not null;
alter table social_posts alter column article_version drop not null;
alter table social_posts add column copy_draft_id uuid;
alter table social_posts add column copy_version int check (copy_version is null or copy_version > 0);
alter table social_posts add constraint social_posts_copy_fk foreign key (tenant_id, copy_draft_id) references copy_drafts(tenant_id, id);
alter table social_posts add constraint social_posts_one_source check (coalesce(
  (article_id is not null and article_version is not null and copy_draft_id is null and copy_version is null)
  or (article_id is null and article_version is null and copy_draft_id is not null and copy_version is not null), false));
`;

const m0031_radar_detail_admin = `
-- Product Radar PR-UI-03/08 (detail + comparison) and PR-UI-10 (platform provider desk).
-- Offers gain shipping and the member's own commission evidence (link, checked date, valid until). Shipping needs the
-- offer currency; evidence never marks a commission "verified" (that stays a platform decision). Unknown stays null.
alter table pr_offers add column shipping_minor bigint check (shipping_minor is null or shipping_minor >= 0);
alter table pr_offers add column commission_evidence_url text check (commission_evidence_url is null or commission_evidence_url ~ '^https://');
alter table pr_offers add column commission_checked_at date;
alter table pr_offers add column commission_valid_until date;
alter table pr_offers add constraint pr_offers_shipping_currency check (coalesce(shipping_minor is null or currency is not null, false));
alter table pr_offers add constraint pr_offers_evidence_dates check (coalesce(commission_valid_until is null or commission_checked_at is null or commission_valid_until >= commission_checked_at, false));
alter table pr_offers add constraint pr_offers_evidence_needs_link check (coalesce((commission_checked_at is null and commission_valid_until is null) or commission_evidence_url is not null, false));
grant update (shipping_minor, commission_evidence_url, commission_checked_at, commission_valid_until) on pr_offers to app_runtime;

-- Emergency stop: who/why/when is kept on the provider row and in audit_events (platform desk, owner connection).
alter table pr_providers add column emergency_reason text check (emergency_reason is null or char_length(emergency_reason) <= 300);
alter table pr_providers add column emergency_at timestamptz;
alter table pr_provider_policies add column created_at timestamptz not null default now();
alter table pr_provider_policies add column note text not null default '' check (char_length(note) <= 300);

insert into permissions (permission_key, description)
  select 'radar:admin', '平台：管理 Product Radar 平台政策與緊急停用' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
insert into role_permissions (role_key, permission_key)
  select 'owner', 'radar:admin' where exists (select 1 from roles where role_key = 'owner') on conflict do nothing;
`;

const m0032_radar_schedules = `
-- Product Radar PR-008 + PR-UI-05: scheduled searches, per-provider rate limits and usage, retries and pausing.
-- A schedule belongs to the workspace (FORCE RLS). Limits and usage are platform data: the runtime can read the limits
-- and can only take quota through pr_take_quota(), which counts one request atomically and refuses (fail closed) when the
-- hourly or 24-hour limit is reached or no limit is configured.
create table pr_scheduled_searches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  name text not null check (char_length(name) between 1 and 60),
  query jsonb not null check (jsonb_typeof(query) = 'object' and length(query::text) <= 2000),
  cadence text not null check (cadence in ('daily','weekly')),
  status text not null default 'active' check (status in ('active','paused')),
  paused_reason text check (paused_reason is null or paused_reason in ('manual','too_many_failures')),
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  last_job_id uuid,
  last_state text check (last_state is null or last_state in ('succeeded','partial_success','failed','rate_limited','budget_exceeded')),
  consecutive_failures int not null default 0 check (consecutive_failures between 0 and 20),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name),
  check (coalesce((status = 'paused') = (paused_reason is not null), false))
);
create index pr_scheduled_due on pr_scheduled_searches (next_run_at) where status = 'active';
alter table pr_scheduled_searches enable row level security;
alter table pr_scheduled_searches force row level security;
create policy pr_scheduled_searches_tenant on pr_scheduled_searches using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
grant select, insert, delete on pr_scheduled_searches to app_runtime;
grant update (name, cadence, status, paused_reason, next_run_at, consecutive_failures, updated_at) on pr_scheduled_searches to app_runtime;

create table pr_provider_limits (
  provider_code text primary key references pr_providers(code),
  hourly_requests int not null check (hourly_requests between 1 and 100000),
  daily_requests int not null check (daily_requests between 1 and 1000000),
  updated_at timestamptz not null default now(),
  check (daily_requests >= hourly_requests)
);
insert into pr_provider_limits (provider_code, hourly_requests, daily_requests)
  select code, case when kind = 'mock' then 600 else 60 end, case when kind = 'mock' then 5000 else 1000 end from pr_providers
on conflict do nothing;
create table pr_provider_usage (
  provider_code text not null references pr_providers(code),
  hour timestamptz not null,
  requests int not null default 0 check (requests >= 0),
  primary key (provider_code, hour)
);
grant select on pr_provider_limits to app_runtime;

create or replace function pr_take_quota(p_provider text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare v_hourly int; v_daily int; v_hour timestamptz := date_trunc('hour', now()); v_used_h int; v_used_d int;
begin
  select hourly_requests, daily_requests into v_hourly, v_daily from pr_provider_limits where provider_code = p_provider;
  if not found then return false; end if;
  insert into pr_provider_usage (provider_code, hour, requests) values (p_provider, v_hour, 0) on conflict do nothing;
  select requests into v_used_h from pr_provider_usage where provider_code = p_provider and hour = v_hour for update;
  select coalesce(sum(requests), 0) into v_used_d from pr_provider_usage where provider_code = p_provider and hour > v_hour - interval '24 hours';
  if v_used_h >= v_hourly or v_used_d >= v_daily then return false; end if;
  update pr_provider_usage set requests = requests + 1 where provider_code = p_provider and hour = v_hour;
  return true;
end $$;
revoke all on function pr_take_quota(text) from public;
grant execute on function pr_take_quota(text) to app_runtime;

insert into retention_policies (key, days, min_days, max_days, description) values
  ('pr_provider_usage', 30, 7, 365, 'Product Radar 平台請求用量（每小時計數）')
on conflict (key) do nothing;
`;

const m0033_radar_launch_review = `
-- Product Radar PR-010: per-provider launch review. A real provider's capability (or the provider itself) can only be
-- enabled when every item passes. Most items are derived from data (eligibility + evidence, a non-v0 policy with
-- evidence, an explicit AI-use decision, a cache time, a rate limit, an emergency stop + lift drill in the last 90 days);
-- the rest are recorded here by the platform desk with a note (terms reviewed, credential kept in the Vault, security
-- review). Platform data: the runtime role has no access at all.
alter table pr_providers add column eligibility_evidence_url text check (eligibility_evidence_url is null or eligibility_evidence_url ~ '^https://');
create table pr_launch_checks (
  provider_code text not null references pr_providers(code),
  item text not null check (item in ('terms','credential','security_review')),
  evidence_url text check (evidence_url is null or evidence_url ~ '^https://'),
  note text not null check (char_length(note) between 5 and 300),
  checked_by uuid not null references users(id),
  checked_at timestamptz not null default now(),
  primary key (provider_code, item),
  check (coalesce(item <> 'terms' or evidence_url is not null, false))
);
`;

const m0034_radar_conversions = `
-- Product Radar PR-009: conversion reports the member downloads from their own platform account. Workspace data
-- (FORCE RLS). A line is unique per (provider, order_id, line_id): importing it again never double counts, only its
-- status can change (and every change is recorded so a rollback can restore it). Refunds / cancellations / clawbacks
-- are adjustment rows, never edits of the original amount. Commission may be unknown (null). Currencies are kept as
-- reported; converting needs an FX snapshot the member records with its source and time (no rate → unknown).
create table pr_conversion_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  provider_code text not null references pr_providers(code),
  file_hash text not null,
  mapping_version text not null,
  state text not null default 'completed' check (state in ('completed','rolled_back')),
  inserted_count int not null default 0,
  updated_count int not null default 0,
  duplicate_count int not null default 0,
  adjusted_count int not null default 0,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  rolled_back_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, provider_code, file_hash)
);
create table pr_conversions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  provider_code text not null references pr_providers(code),
  import_id uuid not null,
  order_id text not null check (order_id ~ '^[A-Za-z0-9._:-]{1,80}$'),
  line_id text not null default '1' check (line_id ~ '^[A-Za-z0-9._:-]{1,40}$'),
  provider_item_id text check (provider_item_id is null or provider_item_id ~ '^[A-Za-z0-9._:-]{1,80}$'),
  offer_id uuid,
  copy_draft_id uuid,
  order_amount_minor bigint not null check (order_amount_minor >= 0),
  currency char(3) not null,
  commission_minor bigint check (commission_minor is null or commission_minor >= 0),
  status text not null check (status in ('pending','confirmed','rejected','cancelled')),
  occurred_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, provider_code, order_id, line_id),
  foreign key (tenant_id, import_id) references pr_conversion_imports(tenant_id, id),
  foreign key (tenant_id, offer_id) references pr_offers(tenant_id, id) on delete set null (offer_id),
  foreign key (tenant_id, copy_draft_id) references copy_drafts(tenant_id, id) on delete set null (copy_draft_id)
);
create index pr_conversions_tenant_time on pr_conversions (tenant_id, occurred_at);
create table pr_conversion_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  conversion_id uuid not null,
  import_id uuid not null,
  external_adjustment_id text not null check (external_adjustment_id ~ '^[A-Za-z0-9._:-]{1,80}$'),
  delta_minor bigint not null,
  reason text not null check (reason in ('refund','cancel','clawback','correction')),
  occurred_at timestamptz not null,
  unique (tenant_id, conversion_id, external_adjustment_id),
  foreign key (tenant_id, conversion_id) references pr_conversions(tenant_id, id) on delete cascade,
  foreign key (tenant_id, import_id) references pr_conversion_imports(tenant_id, id)
);
create table pr_conversion_status_changes (
  tenant_id uuid not null references tenants(id),
  import_id uuid not null,
  conversion_id uuid not null,
  from_status text not null,
  to_status text not null,
  primary key (import_id, conversion_id),
  foreign key (tenant_id, import_id) references pr_conversion_imports(tenant_id, id),
  foreign key (tenant_id, conversion_id) references pr_conversions(tenant_id, id) on delete cascade
);
create table pr_fx_snapshots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  from_currency char(3) not null check (from_currency ~ '^[A-Z]{3}$'),
  to_currency char(3) not null check (to_currency ~ '^[A-Z]{3}$'),
  rate numeric(18,8) not null check (rate > 0),
  source text not null check (char_length(source) between 2 and 80),
  source_url text check (source_url is null or source_url ~ '^https://'),
  observed_at timestamptz not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (from_currency <> to_currency)
);
do $$
declare t text;
begin
  foreach t in array array['pr_conversion_imports','pr_conversions','pr_conversion_adjustments','pr_conversion_status_changes','pr_fx_snapshots'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t || '_tenant', t);
  end loop;
end $$;
grant select, insert on pr_conversion_imports, pr_conversions, pr_conversion_adjustments, pr_conversion_status_changes, pr_fx_snapshots to app_runtime;
grant update (state, rolled_back_at, inserted_count, updated_count, duplicate_count, adjusted_count) on pr_conversion_imports to app_runtime;
grant update (status, updated_at) on pr_conversions to app_runtime;
grant delete on pr_conversions, pr_conversion_adjustments, pr_conversion_status_changes, pr_fx_snapshots to app_runtime;

insert into retention_policies (key, days, min_days, max_days, description) values
  ('pr_conversions', 1095, 365, 3650, 'Product Radar 成效紀錄與匯率快照（會計資料，預設保存 3 年）')
on conflict (key) do nothing;
`;

// Private, workspace-owned ideas. No publication or external requests.
const m0035_copy_ideas = `
create table copy_ideas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 4000),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index copy_ideas_tenant_time on copy_ideas (tenant_id, created_at desc);
alter table copy_ideas enable row level security;
alter table copy_ideas force row level security;
create policy copy_ideas_tenant on copy_ideas using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id());
grant select, insert, delete on copy_ideas to app_runtime;
`;

// Authentication records are accessible only to the trusted server connection, never app_runtime.
const m0036_email_auth = `
create table email_auth_accounts (
  user_id uuid primary key references users(id),
  email text not null unique check (char_length(email) between 3 and 254),
  verified_at timestamptz not null default now()
);
create table email_auth_challenges (
  id uuid primary key default gen_random_uuid(),
  email_key text not null,
  code_hash text not null,
  browser_hash text not null,
  ip_hash text,
  attempts int not null default 0 check (attempts between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index email_auth_challenges_email on email_auth_challenges(email_key, created_at desc);
create index email_auth_challenges_created on email_auth_challenges(created_at);
create table email_auth_sessions (
  token_hash text primary key,
  user_id uuid not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index email_auth_sessions_user on email_auth_sessions(user_id);
alter table email_auth_accounts enable row level security;
alter table email_auth_accounts force row level security;
alter table email_auth_challenges enable row level security;
alter table email_auth_challenges force row level security;
alter table email_auth_sessions enable row level security;
alter table email_auth_sessions force row level security;
revoke all on email_auth_accounts, email_auth_challenges, email_auth_sessions from public, app_runtime;
create policy email_auth_self_read on email_auth_accounts for select to app_runtime using (user_id = app_user_id());
grant select (user_id,email,verified_at) on email_auth_accounts to app_runtime;
`;

const m0037_email_step_up = `
alter table email_auth_sessions add column step_up_at timestamptz;
`;

export const MIGRATIONS: Migration[] = [
  { id: '0001_core', sql: m0001_core },
  { id: '0002_merchandising', sql: m0002_merchandising },
  { id: '0003_content', sql: m0003_content },
  { id: '0004_seo', sql: m0004_seo },
  { id: '0005_promotions', sql: m0005_promotions },
  { id: '0006_blog', sql: m0006_blog },
  { id: '0007_comments', sql: m0007_comments },
  { id: '0008_market_radar', sql: m0008_market_radar },
  { id: '0009_privacy', sql: m0009_privacy },
  { id: '0010_research', sql: m0010_research },
  { id: '0011_surveys', sql: m0011_surveys },
  { id: '0012_outbox_dispatch', sql: m0012_outbox_dispatch },
  { id: '0013_vault_refs', sql: m0013_vault_refs },
  { id: '0014_evidence', sql: m0014_evidence },
  { id: '0015_sites', sql: m0015_sites },
  { id: '0016_site_blocks', sql: m0016_site_blocks },
  { id: '0017_retention', sql: m0017_retention },
  { id: '0018_site_review', sql: m0018_site_review },
  { id: '0019_academy', sql: m0019_academy },
  { id: '0020_site_schedule', sql: m0020_site_schedule },
  { id: '0021_notifications', sql: m0021_notifications },
  { id: '0022_notify_more', sql: m0022_notify_more },
  { id: '0023_academy_quiz', sql: m0023_academy_quiz },
  { id: '0024_studio', sql: m0024_studio },
  { id: '0025_studio_more', sql: m0025_studio_more },
  { id: '0026_copy_studio', sql: m0026_copy_studio },
  { id: '0027_product_radar', sql: m0027_product_radar },
  { id: '0028_radar_watchlists', sql: m0028_radar_watchlists },
  { id: '0029_runtime_membership', sql: m0029_runtime_membership },
  { id: '0030_social_from_copy', sql: m0030_social_from_copy },
  { id: '0031_radar_detail_admin', sql: m0031_radar_detail_admin },
  { id: '0032_radar_schedules', sql: m0032_radar_schedules },
  { id: '0033_radar_launch_review', sql: m0033_radar_launch_review },
  { id: '0034_radar_conversions', sql: m0034_radar_conversions },
  { id: '0035_copy_ideas', sql: m0035_copy_ideas },
  { id: '0036_email_auth', sql: m0036_email_auth },
  { id: '0037_email_step_up', sql: m0037_email_step_up },
];
