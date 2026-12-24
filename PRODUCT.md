# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
Vanilla JS (ES modules), no build step. Static files in `public/` served by the Express API, same origin.

## Users
- Owner: runs a barbershop, salon, nail shop or makeup studio with 1-3 chairs or stations, works from a phone between clients, not technical. Job: see today's bookings, add walk-ins, mark no-shows, keep a booking link to share.
- Client: walk-in or regular customer on a phone, often on mobile data. Job: book a time in under a minute without an account, and cancel from the same link later.

## Product Purpose
Cut no-shows and back-and-forth chat for small South African beauty and grooming businesses. Owner shares one link; clients book free slots; the database makes double-booking impossible. Success: pilot shops drop no-shows under 8% and 3 of 10 convert to paid.

## Per-shop look
Each shop picks one of four styles (barber, salon, nails, makeup) at sign-up and can change it in the Look tab. Stored as `businesses.style`. See DESIGN.md.

## Positioning
Built for SA small shops: works on weak data, +27 phone numbers, rand pricing, POPIA-style SMS consent, owner adds walk-ins by hand.

## Capabilities and Constraints
- Name: "Chairtime", with a clock-hands-as-chair mark (`public/logo-mark.svg`). Kept in one constant (`BRAND` in `public/common.js`).
- Times shown in Africa/Johannesburg (UTC+2, no DST).
- SMS reminders are not built yet. Copy must not promise them as live.
- No payments or deposits yet.
- English only.

## Evidence on Hand
No logos, photos, testimonials or real shop data. Do not fabricate any.

## Product Principles
1. The client finishes a booking with the fewest possible taps.
2. The owner's day view is readable at a glance, one-handed.
3. Never show a time that can't be booked; the database is the final judge.
4. Plain, honest copy. No promises the product can't keep yet.

## Accessibility & Inclusion
Phones in sunlight: high contrast, 44px+ tap targets, text never color-only, keyboard and screen reader usable, reduced motion respected.
