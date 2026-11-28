-- generated from packages/db/src/migrations.ts — do not edit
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
