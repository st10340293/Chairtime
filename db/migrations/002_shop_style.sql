-- Adds the shop's look (barber, salon, nails, makeup). Safe to run more than once.
alter table businesses add column if not exists style text not null default 'barber';
alter table businesses drop constraint if exists businesses_style_check;
alter table businesses add constraint businesses_style_check check (style in ('barber', 'salon', 'nails', 'makeup'));
