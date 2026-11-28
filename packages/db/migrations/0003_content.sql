-- generated from packages/db/src/migrations.ts — do not edit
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
