-- Booking and Reminders App: Postgres schema (Supabase).
-- Run in the Supabase SQL editor or as a migration.

create extension if not exists btree_gist;

-- ---------------------------------------------------------------- tables

create table businesses (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references auth.users(id) on delete cascade,
  name               text not null,
  slug               text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  timezone           text not null default 'Africa/Johannesburg',
  lead_time_min      int  not null default 120 check (lead_time_min >= 0),
  horizon_days       int  not null default 30  check (horizon_days between 1 and 365),
  cancel_cutoff_min  int  not null default 120 check (cancel_cutoff_min >= 0),
  created_at         timestamptz not null default now()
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

-- ------------------------------------------------------------ row security

alter table businesses    enable row level security;
alter table services      enable row level security;
alter table working_hours enable row level security;
alter table time_off      enable row level security;
alter table clients       enable row level security;
alter table bookings      enable row level security;
alter table reminders     enable row level security;

create policy owner_all on businesses
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Every table below is reachable only through a business the caller owns.
create policy owner_all on services for all
  using (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()));
create policy owner_all on working_hours for all
  using (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()));
create policy owner_all on time_off for all
  using (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()));
create policy owner_all on clients for all
  using (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()));
create policy owner_all on bookings for all
  using (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from businesses b where b.id = business_id and b.owner_id = auth.uid()));
create policy owner_all on reminders for all
  using (exists (
    select 1 from bookings k join businesses b on b.id = k.business_id
    where k.id = booking_id and b.owner_id = auth.uid()))
  with check (exists (
    select 1 from bookings k join businesses b on b.id = k.business_id
    where k.id = booking_id and b.owner_id = auth.uid()));

-- Anonymous clients never touch tables directly. They call the functions below.

-- ------------------------------------------------- public booking function

create or replace function create_booking(
  p_slug        text,
  p_service_id  uuid,
  p_starts_at   timestamptz,
  p_name        text,
  p_phone_e164  text,
  p_consent     boolean
) returns table (out_booking_id uuid, out_token uuid)
language plpgsql security definer set search_path = public as $$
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

  if p_starts_at < now() + make_interval(mins => v_business.lead_time_min)
     or p_starts_at > now() + make_interval(days => v_business.horizon_days) then
    raise exception 'outside_booking_window' using errcode = 'P0001';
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
    insert into bookings (business_id, service_id, client_id, starts_at, ends_at)
    values (v_business.id, v_service.id, v_client_id, p_starts_at, v_ends_at)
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

revoke all on function create_booking(text, uuid, timestamptz, text, text, boolean) from public;
grant execute on function create_booking(text, uuid, timestamptz, text, text, boolean) to anon, authenticated;

-- ------------------------------------------- cancel through the SMS link

create or replace function cancel_booking(p_token uuid)
returns text
language plpgsql security definer set search_path = public as $$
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

revoke all on function cancel_booking(uuid) from public;
grant execute on function cancel_booking(uuid) to anon, authenticated;
