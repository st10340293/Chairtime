# Booking and Reminders App

Booking link for barbershops, salons, nail shops and makeup artists. Each shop picks a look (barber, salon, nails, makeup) that dresses its client pages and owner dashboard. Node API on plain Postgres, plain-JS frontend (no build step). Name: Chairtime, mark in `public/logo-mark.svg` (one constant, `BRAND` in `public/common.js`).
Spec: the BA Pack doc.

## Run it

Needs Node 20.6+ and Postgres 14+.

1. Start Postgres. Docker: `docker compose up -d`. Or use a local install and `create database booking`.
2. `cp .env.example .env`, then set `DATABASE_URL` and a `JWT_SECRET` (`openssl rand -hex 32`).
3. `npm install`
4. `npm run migrate` (safe to re-run: empty database gets the full schema, an existing one gets `db/migrations/*.sql`)
5. `npm start`, then open http://localhost:3000/owner. Check: `curl localhost:3000/api/health`

First use: register at `/owner`, add a service, set hours. Share the booking link shown on the Bookings tab (`/b/<slug>`).

## Pages

| Path | Who | What |
| --- | --- | --- |
| `/owner` | Shop owner | Login, bookings by day, added bookings, services, hours, time off, Look (style picker) |
| `/b/:slug` | Client | Pick service, day, time, book |
| `/manage/:token` | Client | View or cancel booking (link given at booking) |


## Tests

    npm test                      # unit tests, no database needed
    TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/booking_test npm test

The second form also runs API integration tests. Create the database first (`create database booking_test`).
Those tests WIPE the public schema, so they refuse to run unless the database name contains "test".

## API

Public (no login)

| Method | Path | What |
| --- | --- | --- |
| GET | `/api/b/:slug` | Shop name, phone, style, active services |
| GET | `/api/b/:slug/img/:kind` | Cover or logo image. 404 if none |
| GET | `/api/b/:slug/slots?serviceId=&date=YYYY-MM-DD` | Free slots for one local day |
| POST | `/api/b/:slug/bookings` | `{serviceId, startsAt, name, phone, consent:true}`. 409 `slot_taken` if lost the race |
| GET | `/api/bookings/:token` | Booking details, `canCancel`, shop phone after cutoff |
| POST | `/api/bookings/:token/cancel` | Cancel from SMS link |

Auth: `POST /api/auth/register` (accepts `style`: barber, salon, nails or makeup; default barber), `POST /api/auth/login`. Both return `{token, slug}`.

Owner (header `Authorization: Bearer <token>`)

| Method | Path | What |
| --- | --- | --- |
| GET | `/api/owner/bookings?date=&days=` | Day or range list, with client no-show count |
| POST | `/api/owner/bookings` | Walk-in or phone booking, skips lead time |
| PATCH | `/api/owner/bookings/:id` | `{status: completed / no_show / cancelled}` |
| GET | `/api/owner/shop` | Name, slug, style, phone for the logged-in shop |
| PUT, DELETE | `/api/owner/shop/image/:kind` | `kind` is `cover` or `logo`. PUT sends the raw JPG, PNG or WebP bytes (max 1.5 MB, type checked from the bytes) |
| PATCH | `/api/owner/shop` | `{style}`. 400 `invalid_style` if not one of the four |
| GET, POST, PATCH | `/api/owner/services` | List, add, edit or deactivate |
| GET, PUT | `/api/owner/working-hours` | PUT replaces the whole week |
| GET, POST, DELETE | `/api/owner/time-off` | Block dates. Does not cancel existing bookings |

## Layout

- `db/schema.sql` tables, overlap constraint, `create_booking`, `cancel_booking`
- `src/slots.js`, `src/phone.js`, `src/reminders.js` pure logic
- `src/app.js` routes. `src/server.js` starts it. `src/auth.js` scrypt passwords and JWT
- `public/` frontend: `common.js` shared helpers, `app.css`, one html + js per page, `themes.css` the four style packs (`html[data-style=...]` overrides tokens from `app.css`), `fonts/` self-hosted (OFL: Hanken Grotesk, Oswald, Cormorant Garamond, Outfit, Josefin Sans)
- `PRODUCT.md` product context, `DESIGN.md` the four style worlds
- `db/migrations/` idempotent upgrade files
- `scripts/migrate.js` applies the schema or upgrades an existing database
- `supabase/schema.sql` older Supabase variant, unused here

## Notes

- `bookings.ends_at` is the blocking end: start + duration + buffer.
- Slot logic only suggests slots. The database constraint decides. Racing clients get `slot_taken`.
- Rate limiting is in memory, per process. Behind a proxy, set `trust proxy` in `app.js`.
- Strict CSP: no inline scripts or styles. Keep it that way when editing pages.
- Not built yet: reminder sender job and SMS provider (so no page promises reminders), password reset.


## Pages

- `/` landing page (`public/index.html`, `landing.css`, no JavaScript). Pictures are in `public/img/`: five illustrations and four screenshots of example booking pages. The example shops are made up. Swap in your own photos when you have them.
- `/owner` login, `/owner#signup` sign up (`auth.css`), then the dashboard.
- `/b/<slug>` booking page, `/manage/<token>` client manage page.
- "Chairtime" is the name (no trademark or domain search done). It is in `public/index.html`, `landing.css`, `owner.js` (`BRAND` in `common.js`) and the page titles.
