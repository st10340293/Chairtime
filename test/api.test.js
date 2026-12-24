// Integration tests against a REAL Postgres. They wipe the public schema, so they
// only run when TEST_DATABASE_URL points at a database whose name contains "test".
//
//   TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/booking_test npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { applySchema } from '../scripts/migrate.js';

const URL_ = process.env.TEST_DATABASE_URL;
const enabled = Boolean(URL_) && /test/i.test(new URL(URL_).pathname);
const skip = enabled ? false : 'set TEST_DATABASE_URL to a database whose name contains "test"';

let pool, server, base;

const call = async (method, path, { body, token } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};

// Local (UTC+2) date N days ahead as YYYY-MM-DD.
const dateAhead = (n) => new Date(Date.now() + n * 86_400_000 + 2 * 3_600_000).toISOString().slice(0, 10);

before(async () => {
  if (!enabled) return;
  pool = new pg.Pool({ connectionString: URL_ });
  await pool.query('drop schema public cascade; create schema public;');
  await applySchema(pool);
  const app = createApp({ pool, jwtSecret: 'x'.repeat(40), rateLimits: false });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end();
});

test('booking flow end to end', { skip }, async (t) => {
  const date = dateAhead(3);
  let token, serviceId, slots, firstSlot, bookingToken, bookingId;

  await t.test('register owner and shop', async () => {
    const r = await call('POST', '/api/auth/register', {
      body: { email: 'Owner@Example.com', password: 'correct horse', businessName: 'Fade Kings', slug: 'fade-kings', phone: '082 555 0100' },
    });
    assert.equal(r.status, 201);
    token = r.data.token;
    assert.equal(r.data.slug, 'fade-kings');
  });

  await t.test('duplicate email and slug rejected', async () => {
    const a = await call('POST', '/api/auth/register', {
      body: { email: 'owner@example.com', password: 'correct horse', businessName: 'X', slug: 'other-shop' },
    });
    assert.equal(a.status, 409);
    assert.equal(a.data.error, 'email_taken');
    const b = await call('POST', '/api/auth/register', {
      body: { email: 'two@example.com', password: 'correct horse', businessName: 'X', slug: 'fade-kings' },
    });
    assert.equal(b.status, 409);
    assert.equal(b.data.error, 'slug_taken');
  });

  await t.test('login works, wrong password does not', async () => {
    const ok = await call('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'correct horse' } });
    assert.equal(ok.status, 200);
    const no = await call('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'wrong horse!' } });
    assert.equal(no.status, 401);
    const ghost = await call('POST', '/api/auth/login', { body: { email: 'nobody@example.com', password: 'whatever12' } });
    assert.equal(ghost.status, 401);
  });

  await t.test('owner routes need a token', async () => {
    assert.equal((await call('GET', '/api/owner/services')).status, 401);
    assert.equal((await call('GET', '/api/owner/services', { token: 'garbage' })).status, 401);
  });

  await t.test('owner sets hours and a service', async () => {
    const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '08:00', end: '17:00' }));
    const h = await call('PUT', '/api/owner/working-hours', { token, body: { workingHours: hours } });
    assert.equal(h.status, 200);
    const s = await call('POST', '/api/owner/services', {
      token, body: { name: 'Cut', priceCents: 10000, durationMin: 30, bufferMin: 15 },
    });
    assert.equal(s.status, 201);
    serviceId = s.data.id;
    const bad = await call('POST', '/api/owner/services', {
      token, body: { name: 'Odd', priceCents: 100, durationMin: 20 },
    });
    assert.equal(bad.status, 400);
  });

  await t.test('public shop page lists the service', async () => {
    const r = await call('GET', '/api/b/fade-kings');
    assert.equal(r.status, 200);
    assert.equal(r.data.services.length, 1);
    assert.equal(r.data.services[0].durationMin, 30);
    assert.equal((await call('GET', '/api/b/nope-shop')).status, 404);
  });

  await t.test('slots come back, 08:00 first, 15 min grid', async () => {
    const r = await call('GET', `/api/b/fade-kings/slots?serviceId=${serviceId}&date=${date}`);
    assert.equal(r.status, 200);
    slots = r.data.slots;
    assert.equal(slots[0].label, '08:00');
    assert.equal(slots[1].label, '08:15');
    assert.equal(slots.at(-1).label, '16:15'); // 30 + 15 buffer must end by 17:00
    firstSlot = slots[0].startsAt;
  });

  await t.test('slots reject bad input', async () => {
    assert.equal((await call('GET', `/api/b/fade-kings/slots?serviceId=nope&date=${date}`)).status, 400);
    assert.equal((await call('GET', `/api/b/fade-kings/slots?serviceId=${serviceId}&date=2026-02-30`)).status, 400);
  });

  await t.test('client books a slot', async () => {
    const r = await call('POST', '/api/b/fade-kings/bookings', {
      body: { serviceId, startsAt: firstSlot, name: 'Thabo', phone: '082 123 4567', consent: true },
    });
    assert.equal(r.status, 201);
    bookingToken = r.data.token;
    bookingId = r.data.bookingId;
  });

  await t.test('same slot again is 409 slot_taken', async () => {
    const r = await call('POST', '/api/b/fade-kings/bookings', {
      body: { serviceId, startsAt: firstSlot, name: 'Sipho', phone: '083 999 8888', consent: true },
    });
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'slot_taken');
  });

  await t.test('booked slot and its buffer vanish from slots', async () => {
    const r = await call('GET', `/api/b/fade-kings/slots?serviceId=${serviceId}&date=${date}`);
    const labels = r.data.slots.map((s) => s.label);
    // booking 08:00-08:45 blocks starts 07:30..08:30 inclusive of grid; new 45-min block must not overlap
    for (const gone of ['08:00', '08:15', '08:30']) assert.ok(!labels.includes(gone), gone);
    assert.ok(labels.includes('08:45'));
  });

  await t.test('consent and phone validated', async () => {
    const noConsent = await call('POST', '/api/b/fade-kings/bookings', {
      body: { serviceId, startsAt: slots[10].startsAt, name: 'Lerato', phone: '083 111 2222', consent: false },
    });
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.data.error, 'consent_required');
    const badPhone = await call('POST', '/api/b/fade-kings/bookings', {
      body: { serviceId, startsAt: slots[10].startsAt, name: 'Lerato', phone: '12345', consent: true },
    });
    assert.equal(badPhone.status, 400);
    assert.equal(badPhone.data.error, 'invalid_phone');
  });

  await t.test('booking too soon is refused', async () => {
    const soon = new Date(Date.now() + 30 * 60_000).toISOString();
    const r = await call('POST', '/api/b/fade-kings/bookings', {
      body: { serviceId, startsAt: soon, name: 'Rush', phone: '083 111 2222', consent: true },
    });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'outside_booking_window');
  });

  await t.test('8 parallel requests for one slot: exactly one wins', async () => {
    const target = slots[20].startsAt;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        call('POST', '/api/b/fade-kings/bookings', {
          body: { serviceId, startsAt: target, name: `Racer ${i}`, phone: `082 000 000${i}`, consent: true },
        })));
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [201, 409, 409, 409, 409, 409, 409, 409]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.data.error === 'slot_taken'));
  });

  await t.test('manage page by token', async () => {
    const r = await call('GET', `/api/bookings/${bookingToken}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.status, 'confirmed');
    assert.equal(r.data.style, 'barber'); // the ticket wears the shop's style
    assert.equal(r.data.canCancel, true);
    assert.equal(r.data.businessPhone, null);
    assert.equal((await call('GET', '/api/bookings/not-a-token')).status, 404);
  });

  await t.test('reminders were created for the booking', async () => {
    const { rows } = await pool.query('select type, status from reminders where booking_id = $1 order by send_at', [bookingId]);
    assert.deepEqual(rows.map((r) => r.type), ['24h', '2h']);
    assert.ok(rows.every((r) => r.status === 'pending'));
  });

  await t.test('owner sees booking with no-show count', async () => {
    const r = await call('GET', `/api/owner/bookings?date=${date}`, { token });
    assert.equal(r.status, 200);
    const mine = r.data.bookings.find((b) => b.id === bookingId);
    assert.equal(mine.clientName, 'Thabo');
    assert.equal(mine.clientPhone, '+27821234567');
    assert.equal(mine.source, 'online');
  });

  await t.test('client cancels by link, slot reopens, reminders cancelled', async () => {
    const c = await call('POST', `/api/bookings/${bookingToken}/cancel`);
    assert.equal(c.status, 200);
    assert.equal(c.data.status, 'cancelled');
    const again = await call('POST', `/api/bookings/${bookingToken}/cancel`);
    assert.equal(again.data.status, 'cancelled');
    const r = await call('GET', `/api/b/fade-kings/slots?serviceId=${serviceId}&date=${date}`);
    assert.ok(r.data.slots.some((s) => s.startsAt === firstSlot));
    const { rows } = await pool.query('select status from reminders where booking_id = $1', [bookingId]);
    assert.ok(rows.every((x) => x.status === 'cancelled'));
  });

  await t.test('cancel after cutoff is refused and shop phone shown', async () => {
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const m = await call('POST', '/api/owner/bookings', {
      token, body: { serviceId, startsAt: soon, name: 'Late', phone: '084 777 6666', consent: true },
    });
    assert.equal(m.status, 201);
    await pool.query(`update businesses set cancel_cutoff_min = 600 where slug = 'fade-kings'`);
    const page = await call('GET', `/api/bookings/${m.data.token}`);
    assert.equal(page.data.canCancel, false);
    assert.equal(page.data.businessPhone, '+27825550100');
    const c = await call('POST', `/api/bookings/${m.data.token}/cancel`);
    assert.equal(c.status, 403);
    assert.equal(c.data.error, 'past_cancel_cutoff');
    await pool.query(`update businesses set cancel_cutoff_min = 120 where slug = 'fade-kings'`);
  });

  await t.test('owner marks no-show, count shows next time', async () => {
    const book = await call('POST', '/api/b/fade-kings/bookings', {
      body: { serviceId, startsAt: slots[30].startsAt, name: 'Ghost', phone: '079 000 1111', consent: true },
    });
    assert.equal(book.status, 201);
    const patch = await call('PATCH', `/api/owner/bookings/${book.data.bookingId}`, { token, body: { status: 'no_show' } });
    assert.equal(patch.status, 200);
    const again = await call('PATCH', `/api/owner/bookings/${book.data.bookingId}`, { token, body: { status: 'completed' } });
    assert.equal(again.status, 404); // already closed
    const bad = await call('PATCH', `/api/owner/bookings/${book.data.bookingId}`, { token, body: { status: 'confirmed' } });
    assert.equal(bad.status, 400);
  });

  await t.test('owner time off removes slots', async () => {
    const s = new Date(slots[0].startsAt);
    const e = new Date(s.getTime() + 2 * 3_600_000);
    const r = await call('POST', '/api/owner/time-off', { token, body: { startsAt: s.toISOString(), endsAt: e.toISOString(), reason: 'Dentist' } });
    assert.equal(r.status, 201);
    const sl = await call('GET', `/api/b/fade-kings/slots?serviceId=${serviceId}&date=${date}`);
    assert.equal(sl.data.slots[0].label, '10:00');
    assert.equal((await call('DELETE', `/api/owner/time-off/${r.data.id}`, { token })).status, 200);
  });

  await t.test("another owner cannot touch this shop's data", async () => {
    const other = await call('POST', '/api/auth/register', {
      body: { email: 'rival@example.com', password: 'another pass', businessName: 'Rival Cuts', slug: 'rival-cuts' },
    });
    const list = await call('GET', `/api/owner/bookings?date=${date}`, { token: other.data.token });
    assert.deepEqual(list.data.bookings, []);
    const patch = await call('PATCH', `/api/owner/bookings/${bookingId}`, { token: other.data.token, body: { status: 'completed' } });
    assert.equal(patch.status, 404);
    const svc = await call('PATCH', `/api/owner/services/${serviceId}`, { token: other.data.token, body: { name: 'Hacked' } });
    assert.equal(svc.status, 404);
    const mine = await call('GET', '/api/owner/services', { token });
    assert.equal(mine.data.services[0].name, 'Cut');
  });
});

test('pages and scripts are served with strict headers', { skip }, async () => {
  for (const path of ['/owner', '/b/anything', '/manage/anything']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  }
  for (const path of ['/app.css', '/themes.css', '/common.js', '/book.js', '/manage.js', '/owner.js', '/shared/phone.js', '/fonts/hanken-grotesk-latin-wght-normal.woff2', '/fonts/oswald-latin-wght-normal.woff2', '/fonts/cormorant-garamond-latin-wght-normal.woff2', '/fonts/outfit-latin-wght-normal.woff2', '/fonts/josefin-sans-latin-wght-normal.woff2']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  assert.match((await fetch(base + '/shared/phone.js')).headers.get('content-type'), /javascript/);
  const root = await fetch(base + '/');
  assert.equal(root.status, 200);
  const html = await root.text();
  assert.match(html, /<h1[^>]*>Online booking for barbershops/);
  assert.doesNotMatch(html, /style=|<style|<script/); // strict CSP: no inline code or styles on the landing page
  for (const path of ['/landing.css', '/auth.css', '/img/barber.webp', '/img/salon.webp', '/img/nails.webp', '/img/makeup.webp', '/img/about.webp', '/img/phone-barber.webp', '/img/phone-salon.webp', '/img/phone-nails.webp', '/img/phone-makeup.webp']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  for (const m of html.matchAll(/(?:src|href)="(\/[^"#]*)/g)) {
    const url = m[1].split('?')[0];
    if (url === '/' || url === '/owner') continue; // pages
    assert.equal((await fetch(base + url)).status, 200, `landing asset ${url}`);
  }
  assert.equal((await fetch(base + '/src/app.js')).status, 404); // server code is not served
  assert.equal((await fetch(base + '/.env')).status, 404);
});

test('owner shop endpoint', { skip }, async () => {
  assert.equal((await call('GET', '/api/owner/shop')).status, 401);
  const login = await call('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'correct horse' } });
  const r = await call('GET', '/api/owner/shop', { token: login.data.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Fade Kings', slug: 'fade-kings', style: 'barber', images: { cover: null, logo: null }, phone: '+27825550100' });
});

test('shop style: default, change, validation, shown to clients', { skip }, async () => {
  const login = await call('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'correct horse' } });
  const token = login.data.token;
  assert.equal((await call('GET', '/api/b/fade-kings')).data.style, 'barber');
  assert.equal((await call('PATCH', '/api/owner/shop', { body: { style: 'makeup' } })).status, 401);
  for (const bad of [undefined, '', 'goth', 42, null]) {
    const r = await call('PATCH', '/api/owner/shop', { token, body: { style: bad } });
    assert.equal(r.status, 400, String(bad));
    assert.equal(r.data.error, 'invalid_style');
  }
  for (const style of ['salon', 'nails', 'makeup', 'barber']) {
    assert.equal((await call('PATCH', '/api/owner/shop', { token, body: { style } })).status, 200);
    assert.equal((await call('GET', '/api/owner/shop', { token })).data.style, style);
    assert.equal((await call('GET', '/api/b/fade-kings')).data.style, style);
  }
  // register picks a style; an unknown one is refused; none given means barber
  const reg = (body) => call('POST', '/api/auth/register', { body: { password: 'long enough pw', ...body } });
  assert.equal((await reg({ email: 'bad@example.com', businessName: 'Bad', slug: 'bad-style', style: 'neon' })).data.error, 'invalid_style');
  assert.equal((await reg({ email: 'nails@example.com', businessName: 'Glossy', slug: 'glossy-nails', style: 'nails' })).status, 201);
  assert.equal((await call('GET', '/api/b/glossy-nails')).data.style, 'nails');
  assert.equal((await reg({ email: 'plain@example.com', businessName: 'Plain', slug: 'plain-shop' })).status, 201);
  assert.equal((await call('GET', '/api/b/plain-shop')).data.style, 'barber');
});

test('malformed input never 500s', { skip }, async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json',
  });
  assert.equal(res.status, 400);
  assert.equal((await call('GET', '/api/does-not-exist')).status, 404);
  assert.equal((await call('POST', '/api/b/fade-kings/bookings', { body: {} })).status, 400);
});

test('shop images: upload, serve, replace, delete, validation', { skip }, async () => {
  const login = await call('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'correct horse' } });
  const token = login.data.token;
  const put = (kind, bytes, extra = {}) => fetch(`${base}/api/owner/shop/image/${kind}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', ...(extra.noAuth ? {} : { Authorization: `Bearer ${token}` }) }, body: bytes,
  });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, 3)]);
  assert.equal((await put('cover', jpeg, { noAuth: true })).status, 401);
  assert.equal((await put('banner', jpeg)).status, 400);
  assert.equal((await put('cover', Buffer.from('<svg onload=alert(1)></svg>'.padEnd(200, ' ')))).status, 400);
  assert.equal((await put('cover', Buffer.alloc(0))).status, 400);
  assert.equal((await put('cover', Buffer.concat([jpeg, Buffer.alloc(1_600_000)]))).status, 413);
  const ok = await put('cover', jpeg);
  assert.equal(ok.status, 200);
  const v1 = (await ok.json()).images.cover;
  assert.ok(v1 > 0);
  assert.equal((await put('logo', png)).status, 200);
  const shop = await call('GET', '/api/b/fade-kings');
  assert.ok(shop.data.images.cover > 0 && shop.data.images.logo > 0);
  const img = await fetch(`${base}/api/b/fade-kings/img/cover`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), jpeg);
  assert.equal((await fetch(`${base}/api/b/fade-kings/img/logo`)).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/api/b/fade-kings/img/banner`)).status, 404);
  assert.equal((await fetch(`${base}/api/b/glossy-nails/img/cover`)).status, 404);
  assert.equal((await call('DELETE', '/api/owner/shop/image/cover')).status, 401);
  const del = await call('DELETE', '/api/owner/shop/image/cover', { token });
  assert.equal(del.data.images.cover, null);
  assert.ok(del.data.images.logo > 0);
  assert.equal((await fetch(`${base}/api/b/fade-kings/img/cover`)).status, 404);
  await call('DELETE', '/api/owner/shop/image/logo', { token });
});
