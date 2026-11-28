-- generated from packages/db/src/migrations.ts — do not edit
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
