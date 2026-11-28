-- generated from packages/db/src/migrations.ts — do not edit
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
