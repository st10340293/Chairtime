-- Cover photo and logo per shop. Safe to run more than once.
create table if not exists business_images (
  business_id   uuid not null references businesses(id) on delete cascade,
  kind          text not null check (kind in ('cover', 'logo')),
  content_type  text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  data          bytea not null check (octet_length(data) between 100 and 1500000),
  updated_at    timestamptz not null default now(),
  primary key (business_id, kind)
);
