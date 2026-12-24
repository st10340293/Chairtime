-- Booking and Reminders App: plain Postgres schema (14+). No Supabase needed.
-- Access control lives in the API (src/app.js), not in row-level security.

create extension if not exists btree_gist;

-- ---------------------------------------------------------------- tables

create table owners (
  id             uuid primary key default gen_random_uuid(),
  email          text not null unique check (email = lower(email)),
  password_hash  text not null,
  created_at     timestamptz not null default now()
);

create table businesses (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null unique references owners(id) on delete cascade, -- one shop per owner in MVP
  name               text not null,
  slug               text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  phone_e164         text check (phone_e164 is null or phone_e164 ~ '^\+27[1-8][0-9]{8}$'),
  style              text not null default 'barber' check (style in ('barber', 'salon', 'nails', 'makeup')),
  timezone           text not null default 'Africa/Johannesburg',
  lead_time_min      int  not null default 120 check (lead_time_min >= 0),
  horizon_days       int  not null default 30  check (horizon_days between 1 and 365),
  cancel_cutoff_min  int  not null default 120 check (cancel_cutoff_min >= 0),
  created_at         timestamptz not null default now()
);

-- Cover photo and logo per shop (kind: cover or logo). Small, resized by the browser first.
create table business_images (
  business_id   uuid not null references businesses(id) on delete cascade,
  kind          text not null check (kind in ('cover', 'logo')),
  content_type  text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  data          bytea not null check (octet_length(data) between 100 and 1500000),
  updated_at    timestamptz not null default now(),
  primary key (business_id, kind)
);

create table services (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references businesses(id) on delete cascade,
  name          text not null,
  price_cents   int  not null check (price_cents >= 0),
  duration_min  int  not null check (duration_min > 0 and duration_min % 15 = 0),
  buffer_min    int  not null default 0 check (buffer_min >= 0),
  active        boolean not null default true
);

create table working_hours (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references businesses(id) on delete cascade,
  weekday      int  not null check (weekday between 0 and 6), -- 0 = Sunday
  start_time   time not null,
  end_time     time not null,
  check (end_time > start_time)
);

create table time_off (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references businesses(id) on delete cascade,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  reason       text,
  check (ends_at > starts_at)
);

create table clients (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references businesses(id) on delete cascade,
  name         text not null,
  phone_e164   text not null check (phone_e164 ~ '^\+27[1-8][0-9]{8}$'),
  sms_consent  boolean not null default false,
  consent_at   timestamptz,
  unique (business_id, phone_e164)
);

create type booking_status as enum ('confirmed', 'completed', 'cancelled', 'no_show');

create table bookings (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references businesses(id) on delete cascade,
  service_id   uuid not null references services(id),
  client_id    uuid not null references clients(id),
  starts_at    timestamptz not null,
  -- BLOCKING end = start + duration + buffer. Slot logic and the overlap
  -- constraint both use this column, so buffers are enforced everywhere.
  ends_at      timestamptz not null,
  status       booking_status not null default 'confirmed',
  token        uuid not null default gen_random_uuid() unique, -- confirm/cancel link
  source       text not null default 'online' check (source in ('online', 'manual')),
  created_at   timestamptz not null default now(),
  check (ends_at > starts_at)
);

-- The double-booking guard. Concurrent inserts cannot both succeed.
alter table bookings add constraint bookings_no_overlap
  exclude using gist (
    business_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status = 'confirmed');

create index bookings_business_start_idx on bookings (business_id, starts_at);

create type reminder_status as enum ('pending', 'sent', 'failed', 'cancelled');

create table reminders (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null references bookings(id) on delete cascade,
  type          text not null check (type in ('24h', '2h')),
  send_at       timestamptz not null,
  status        reminder_status not null default 'pending',
  provider_ref  text,
  attempts      int not null default 0,
  unique (booking_id, type) -- one reminder per type per booking
);

-- Reminder job reads this index every 5 minutes.
create index reminders_due_idx on reminders (send_at) where status = 'pending';

-- ------------------------------------------------------ create_booking
-- Online bookings obey lead time and horizon. Manual bookings (owner adds
-- a walk-in or phone booking) skip both, but cannot start more than
-- 15 minutes in the past.

create or replace function create_booking(
  p_slug        text,
  p_service_id  uuid,
  p_starts_at   timestamptz,
  p_name        text,
  p_phone_e164  text,
  p_consent     boolean,
  p_source      text default 'online'
) returns table (out_booking_id uuid, out_token uuid)
language plpgsql as $$
declare
  v_business   businesses%rowtype;
  v_service    services%rowtype;
  v_client_id  uuid;
  v_ends_at    timestamptz;
  v_booking_id uuid;
  v_token      uuid;
begin
  if not p_consent then
    raise exception 'consent_required' using errcode = 'P0001';
  end if;

  select * into v_business from businesses where slug = p_slug;
  if not found then
    raise exception 'business_not_found' using errcode = 'P0001';
  end if;

  select * into v_service from services
   where id = p_service_id and business_id = v_business.id and active;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0001';
  end if;

  if p_source = 'online' then
    if p_starts_at < now() + make_interval(mins => v_business.lead_time_min)
       or p_starts_at > now() + make_interval(days => v_business.horizon_days) then
      raise exception 'outside_booking_window' using errcode = 'P0001';
    end if;
  elsif p_starts_at < now() - interval '15 minutes' then
    raise exception 'in_the_past' using errcode = 'P0001';
  end if;

  v_ends_at := p_starts_at + make_interval(mins => v_service.duration_min + v_service.buffer_min);

  insert into clients (business_id, name, phone_e164, sms_consent, consent_at)
  values (v_business.id, p_name, p_phone_e164, true, now())
  on conflict (business_id, phone_e164) do update
    set name = excluded.name,
        sms_consent = true,
        consent_at = coalesce(clients.consent_at, now())
  returning id into v_client_id;

  begin
    insert into bookings (business_id, service_id, client_id, starts_at, ends_at, source)
    values (v_business.id, v_service.id, v_client_id, p_starts_at, v_ends_at, p_source)
    returning id, token into v_booking_id, v_token;
  exception when exclusion_violation then
    raise exception 'slot_taken' using errcode = 'P0001';
  end;

  insert into reminders (booking_id, type, send_at)
  select v_booking_id, r.type, p_starts_at - r.before
    from (values ('24h', interval '24 hours'), ('2h', interval '2 hours')) as r(type, before)
   where p_starts_at - r.before > now();

  return query select v_booking_id, v_token;
end $$;

-- ------------------------------------------- cancel through the SMS link

create or replace function cancel_booking(p_token uuid)
returns text
language plpgsql as $$
declare
  v_booking   bookings%rowtype;
  v_cutoff    int;
begin
  select * into v_booking from bookings where token = p_token for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if v_booking.status <> 'confirmed' then
    return v_booking.status::text; -- already cancelled, done, etc.
  end if;

  select cancel_cutoff_min into v_cutoff from businesses where id = v_booking.business_id;
  if now() > v_booking.starts_at - make_interval(mins => v_cutoff) then
    raise exception 'past_cancel_cutoff' using errcode = 'P0001';
  end if;

  update bookings set status = 'cancelled' where id = v_booking.id;
  update reminders set status = 'cancelled'
   where booking_id = v_booking.id and status = 'pending';
  return 'cancelled';
end $$;
