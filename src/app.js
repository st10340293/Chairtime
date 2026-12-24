import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { generateSlots, toUtc } from './slots.js';
import { normalisePhone } from './phone.js';
import { hashPassword, verifyPassword, signToken, verifyToken } from './auth.js';
import { rateLimit } from './ratelimit.js';

const STYLES = ['barber', 'salon', 'nails', 'makeup'];
const IMAGE_KINDS = ['cover', 'logo'];
const IMAGE_MAX = 1_500_000;
// Real file signatures. The Content-Type header alone is not trusted. No SVG on purpose.
function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const PHONE_MODULE = fileURLToPath(new URL('./phone.js', import.meta.url));

// Pages and scripts are same-origin only. Manage links carry a secret token in the
// URL, so no referrer is ever sent.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

// Error messages raised by create_booking / cancel_booking in the DB.
const DOMAIN_ERRORS = {
  consent_required: 400,
  business_not_found: 404,
  service_not_found: 404,
  outside_booking_window: 400,
  in_the_past: 400,
  slot_taken: 409,
  booking_not_found: 404,
  past_cancel_cutoff: 403,
};

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const bad = (code) => new HttpError(400, code);

const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
const isDate = (v) =>
  typeof v === 'string' && DATE_RE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const isText = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const parseInstant = (v) => {
  const d = new Date(v);
  return typeof v === 'string' && !Number.isNaN(d.getTime()) ? d : null;
};

export function createApp({ pool, jwtSecret, corsOrigin = '', rateLimits = true }) {
  if (!jwtSecret || jwtSecret.length < 32) throw new Error('jwtSecret must be at least 32 characters');

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set(SECURITY_HEADERS);
    next();
  });
  app.use(express.json({ limit: '10kb' }));

  if (corsOrigin) {
    app.use((req, res, next) => {
      res.set('Access-Control-Allow-Origin', corsOrigin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }

  const limit = (windowMs, max) =>
    rateLimits ? rateLimit({ windowMs, max }) : (_req, _res, next) => next();
  const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const query = async (text, params) => (await pool.query(text, params)).rows;

  async function tx(fn) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const out = await fn(client);
      await client.query('commit');
      return out;
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // ------------------------------------------------------------ health

  app.get('/api/health', h(async (_req, res) => {
    await query('select 1');
    res.json({ ok: true });
  }));

  // Which images a shop has, as cache-busting version numbers (ms since epoch).
  async function imageVersions(businessId) {
    const rows = await query(
      `select kind, (extract(epoch from updated_at) * 1000)::bigint as v
         from business_images where business_id = $1`, [businessId]);
    const out = { cover: null, logo: null };
    for (const r of rows) out[r.kind] = Number(r.v);
    return out;
  }

  // ------------------------------------------------------- public: shop

  app.get('/api/b/:slug/img/:kind', limit(60_000, 240), h(async (req, res) => {
    if (!IMAGE_KINDS.includes(req.params.kind)) throw new HttpError(404, 'not_found');
    const [img] = await query(
      `select i.content_type, i.data from business_images i
         join businesses b on b.id = i.business_id
        where b.slug = $1 and i.kind = $2`, [req.params.slug, req.params.kind]);
    if (!img) throw new HttpError(404, 'not_found');
    res.set({ 'Content-Type': img.content_type, 'Cache-Control': 'public, max-age=3600' });
    res.send(img.data);
  }));

  app.get('/api/b/:slug', limit(60_000, 120), h(async (req, res) => {
    const [biz] = await query(
      `select id, name, slug, style, phone_e164, lead_time_min, horizon_days
         from businesses where slug = $1`, [req.params.slug]);
    if (!biz) throw new HttpError(404, 'business_not_found');
    const images = await imageVersions(biz.id);
    const services = await query(
      `select id, name, price_cents, duration_min
         from services where business_id = $1 and active order by name`, [biz.id]);
    res.json({
      name: biz.name,
      slug: biz.slug,
      style: biz.style,
      images,
      phone: biz.phone_e164,
      leadTimeMin: biz.lead_time_min,
      horizonDays: biz.horizon_days,
      services: services.map((s) => ({
        id: s.id, name: s.name, priceCents: s.price_cents, durationMin: s.duration_min,
      })),
    });
  }));

  app.get('/api/b/:slug/slots', limit(60_000, 120), h(async (req, res) => {
    const { serviceId, date } = req.query;
    if (!isUuid(serviceId)) throw bad('invalid_service');
    if (!isDate(date)) throw bad('invalid_date');

    const [biz] = await query(
      'select id, lead_time_min, horizon_days from businesses where slug = $1', [req.params.slug]);
    if (!biz) throw new HttpError(404, 'business_not_found');
    const [svc] = await query(
      'select duration_min, buffer_min from services where id = $1 and business_id = $2 and active',
      [serviceId, biz.id]);
    if (!svc) throw new HttpError(404, 'service_not_found');

    const dayStart = toUtc(date, '00:00');
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);

    const [workingHours, timeOff, bookings] = await Promise.all([
      query(
        `select weekday, to_char(start_time, 'HH24:MI') as start, to_char(end_time, 'HH24:MI') as "end"
           from working_hours where business_id = $1`, [biz.id]),
      query(
        `select starts_at as "startsAt", ends_at as "endsAt" from time_off
          where business_id = $1 and starts_at < $3 and ends_at > $2`, [biz.id, dayStart, dayEnd]),
      query(
        `select starts_at as "startsAt", ends_at as "endsAt", status from bookings
          where business_id = $1 and status = 'confirmed' and starts_at < $3 and ends_at > $2`,
        [biz.id, dayStart, dayEnd]),
    ]);

    const slots = generateSlots({
      date,
      service: { durationMin: svc.duration_min, bufferMin: svc.buffer_min },
      workingHours,
      timeOff,
      bookings,
      leadTimeMin: biz.lead_time_min,
      horizonDays: biz.horizon_days,
    });
    res.json({ date, slots: slots.map(({ startsAt, label }) => ({ startsAt, label })) });
  }));

  app.post('/api/b/:slug/bookings', limit(60_000, 20), h(async (req, res) => {
    const { serviceId, startsAt, name, phone, consent } = req.body ?? {};
    if (!isUuid(serviceId)) throw bad('invalid_service');
    const start = parseInstant(startsAt);
    if (!start) throw bad('invalid_start');
    if (!isText(name, 1, 80)) throw bad('invalid_name');
    const phoneE164 = normalisePhone(phone);
    if (!phoneE164) throw bad('invalid_phone');
    if (consent !== true) throw bad('consent_required');

    const [row] = await query(
      'select * from create_booking($1, $2, $3, $4, $5, $6)',
      [req.params.slug, serviceId, start, name.trim(), phoneE164, true]);
    res.status(201).json({ bookingId: row.out_booking_id, token: row.out_token });
  }));

  // ------------------------------------------- public: manage by token

  app.get('/api/bookings/:token', limit(60_000, 60), h(async (req, res) => {
    if (!isUuid(req.params.token)) throw new HttpError(404, 'booking_not_found');
    const [b] = await query(
      `select b.starts_at, b.ends_at, b.status, s.name as service_name, s.price_cents,
              biz.name as business_name, biz.style as business_style, biz.id as business_id, biz.slug as business_slug, biz.phone_e164 as business_phone, biz.cancel_cutoff_min
         from bookings b
         join services s on s.id = b.service_id
         join businesses biz on biz.id = b.business_id
        where b.token = $1`, [req.params.token]);
    if (!b) throw new HttpError(404, 'booking_not_found');
    const canCancel =
      b.status === 'confirmed' &&
      Date.now() < b.starts_at.getTime() - b.cancel_cutoff_min * 60_000;
    res.json({
      business: b.business_name,
      slug: b.business_slug,
      images: await imageVersions(b.business_id),
      style: b.business_style,
      service: b.service_name,
      priceCents: b.price_cents,
      startsAt: b.starts_at,
      status: b.status,
      canCancel,
      // After the cutoff the client is shown the shop's number instead.
      businessPhone: b.status === 'confirmed' && !canCancel ? b.business_phone : null,
    });
  }));

  app.post('/api/bookings/:token/cancel', limit(60_000, 20), h(async (req, res) => {
    if (!isUuid(req.params.token)) throw new HttpError(404, 'booking_not_found');
    const [row] = await query('select cancel_booking($1) as status', [req.params.token]);
    res.json({ status: row.status });
  }));

  // ------------------------------------------------------------- auth

  app.post('/api/auth/register', limit(60_000, 10), h(async (req, res) => {
    const { email, password, businessName, slug, phone, style = 'barber' } = req.body ?? {};
    if (typeof email !== 'string' || !EMAIL_RE.test(email) || email.length > 254) throw bad('invalid_email');
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw bad('weak_password');
    if (!isText(businessName, 1, 80)) throw bad('invalid_business_name');
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) throw bad('invalid_slug');
    if (!STYLES.includes(style)) throw bad('invalid_style');
    let phoneE164 = null;
    if (phone !== undefined && phone !== null && phone !== '') {
      phoneE164 = normalisePhone(phone);
      if (!phoneE164) throw bad('invalid_phone');
    }

    const passwordHash = await hashPassword(password);
    try {
      const out = await tx(async (c) => {
        const o = await c.query(
          'insert into owners (email, password_hash) values ($1, $2) returning id',
          [email.toLowerCase(), passwordHash]);
        const b = await c.query(
          `insert into businesses (owner_id, name, slug, phone_e164, style)
           values ($1, $2, $3, $4, $5) returning id, slug`,
          [o.rows[0].id, businessName.trim(), slug, phoneE164, style]);
        return { ownerId: o.rows[0].id, businessId: b.rows[0].id, slug: b.rows[0].slug };
      });
      const token = signToken({ sub: out.ownerId, bid: out.businessId }, jwtSecret);
      res.status(201).json({ token, slug: out.slug });
    } catch (err) {
      if (err.code === '23505' && err.constraint === 'owners_email_key') throw new HttpError(409, 'email_taken');
      if (err.code === '23505' && err.constraint === 'businesses_slug_key') throw new HttpError(409, 'slug_taken');
      throw err;
    }
  }));

  let dummyHash;
  app.post('/api/auth/login', limit(60_000, 10), h(async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') throw bad('invalid_credentials');
    const [owner] = await query(
      `select o.id, o.password_hash, b.id as business_id, b.slug
         from owners o join businesses b on b.owner_id = o.id where o.email = $1`,
      [email.toLowerCase()]);
    // Hash a dummy when the email is unknown so timing does not reveal accounts.
    dummyHash ??= await hashPassword('dummy-password');
    const ok = await verifyPassword(password, owner ? owner.password_hash : dummyHash);
    if (!owner || !ok) throw new HttpError(401, 'invalid_credentials');
    res.json({ token: signToken({ sub: owner.id, bid: owner.business_id }, jwtSecret), slug: owner.slug });
  }));

  // ------------------------------------------------------ owner routes

  const owner = express.Router();
  owner.use((req, res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') ?? '');
    const claims = m && verifyToken(m[1], jwtSecret);
    if (!claims?.bid) return res.status(401).json({ error: 'unauthorized' });
    req.businessId = claims.bid;
    next();
  });

  owner.get('/shop', h(async (req, res) => {
    const [b] = await query('select name, slug, style, phone_e164 from businesses where id = $1', [req.businessId]);
    if (!b) throw new HttpError(401, 'unauthorized');
    res.json({ name: b.name, slug: b.slug, style: b.style, images: await imageVersions(req.businessId), phone: b.phone_e164 });
  }));

  // Raw image body (the browser resizes first). Type is checked from the bytes, not the header.
  owner.put('/shop/image/:kind', express.raw({ type: () => true, limit: IMAGE_MAX }), h(async (req, res) => {
    if (!IMAGE_KINDS.includes(req.params.kind)) throw bad('invalid_image_kind');
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const type = sniffImage(buf);
    if (!type) throw bad('invalid_image');
    await query(
      `insert into business_images (business_id, kind, content_type, data) values ($1, $2, $3, $4)
       on conflict (business_id, kind) do update
         set content_type = excluded.content_type, data = excluded.data, updated_at = now()`,
      [req.businessId, req.params.kind, type, buf]);
    res.json({ images: await imageVersions(req.businessId) });
  }));

  owner.delete('/shop/image/:kind', h(async (req, res) => {
    if (!IMAGE_KINDS.includes(req.params.kind)) throw bad('invalid_image_kind');
    await query('delete from business_images where business_id = $1 and kind = $2', [req.businessId, req.params.kind]);
    res.json({ images: await imageVersions(req.businessId) });
  }));

  owner.patch('/shop', h(async (req, res) => {
    const { style } = req.body ?? {};
    if (!STYLES.includes(style)) throw bad('invalid_style');
    await query('update businesses set style = $1 where id = $2', [style, req.businessId]);
    res.json({ style });
  }));

  owner.get('/bookings', h(async (req, res) => {
    const date = req.query.date;
    const days = req.query.days === undefined ? 1 : Number(req.query.days);
    if (!isDate(date)) throw bad('invalid_date');
    if (!isInt(days, 1, 31)) throw bad('invalid_days');
    const from = toUtc(date, '00:00');
    const to = new Date(from.getTime() + days * DAY_MS);
    const rows = await query(
      `select b.id, b.starts_at, b.ends_at, b.status, b.source,
              s.name as service_name, c.name as client_name, c.phone_e164 as client_phone,
              (select count(*)::int from bookings x
                where x.client_id = c.id and x.status = 'no_show') as client_no_shows
         from bookings b
         join services s on s.id = b.service_id
         join clients c on c.id = b.client_id
        where b.business_id = $1 and b.starts_at >= $2 and b.starts_at < $3
        order by b.starts_at`, [req.businessId, from, to]);
    res.json({
      bookings: rows.map((r) => ({
        id: r.id, startsAt: r.starts_at, endsAt: r.ends_at, status: r.status, source: r.source,
        service: r.service_name, clientName: r.client_name, clientPhone: r.client_phone,
        clientNoShows: r.client_no_shows,
      })),
    });
  }));

  owner.patch('/bookings/:id', h(async (req, res) => {
    const status = req.body?.status;
    if (!isUuid(req.params.id)) throw new HttpError(404, 'booking_not_found');
    if (!['completed', 'no_show', 'cancelled'].includes(status)) throw bad('invalid_status');
    await tx(async (c) => {
      const r = await c.query(
        `update bookings set status = $1
          where id = $2 and business_id = $3 and status = 'confirmed' returning id`,
        [status, req.params.id, req.businessId]);
      if (!r.rowCount) throw new HttpError(404, 'booking_not_found');
      await c.query(
        `update reminders set status = 'cancelled' where booking_id = $1 and status = 'pending'`,
        [req.params.id]);
    });
    res.json({ status });
  }));

  // Walk-ins and phone bookings. Same overlap guard, no lead-time limit.
  owner.post('/bookings', h(async (req, res) => {
    const { serviceId, startsAt, name, phone, consent } = req.body ?? {};
    if (!isUuid(serviceId)) throw bad('invalid_service');
    const start = parseInstant(startsAt);
    if (!start) throw bad('invalid_start');
    if (!isText(name, 1, 80)) throw bad('invalid_name');
    const phoneE164 = normalisePhone(phone);
    if (!phoneE164) throw bad('invalid_phone');
    if (consent !== true) throw bad('consent_required');
    const [biz] = await query('select slug from businesses where id = $1', [req.businessId]);
    const [row] = await query(
      `select * from create_booking($1, $2, $3, $4, $5, $6, 'manual')`,
      [biz.slug, serviceId, start, name.trim(), phoneE164, true]);
    res.status(201).json({ bookingId: row.out_booking_id, token: row.out_token });
  }));

  owner.get('/services', h(async (req, res) => {
    const rows = await query(
      `select id, name, price_cents, duration_min, buffer_min, active
         from services where business_id = $1 order by name`, [req.businessId]);
    res.json({
      services: rows.map((s) => ({
        id: s.id, name: s.name, priceCents: s.price_cents, durationMin: s.duration_min,
        bufferMin: s.buffer_min, active: s.active,
      })),
    });
  }));

  const serviceFields = (body, partial) => {
    const out = {};
    const check = (key, ok, err) => {
      if (body[key] === undefined) {
        if (!partial) throw bad(err);
        return;
      }
      if (!ok(body[key])) throw bad(err);
      out[key] = typeof body[key] === 'string' ? body[key].trim() : body[key];
    };
    check('name', (v) => isText(v, 1, 80), 'invalid_name');
    check('priceCents', (v) => isInt(v, 0, 10_000_000), 'invalid_price');
    check('durationMin', (v) => isInt(v, 15, 480) && v % 15 === 0, 'invalid_duration');
    if (body.bufferMin !== undefined) check('bufferMin', (v) => isInt(v, 0, 120), 'invalid_buffer');
    if (partial) check('active', (v) => typeof v === 'boolean', 'invalid_active');
    return out;
  };

  owner.post('/services', h(async (req, res) => {
    const f = serviceFields(req.body ?? {}, false);
    const [row] = await query(
      `insert into services (business_id, name, price_cents, duration_min, buffer_min)
       values ($1, $2, $3, $4, $5) returning id`,
      [req.businessId, f.name, f.priceCents, f.durationMin, f.bufferMin ?? 0]);
    res.status(201).json({ id: row.id });
  }));

  owner.patch('/services/:id', h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new HttpError(404, 'service_not_found');
    const f = serviceFields(req.body ?? {}, true);
    const columns = { name: 'name', priceCents: 'price_cents', durationMin: 'duration_min', bufferMin: 'buffer_min', active: 'active' };
    const keys = Object.keys(f);
    if (!keys.length) throw bad('nothing_to_update');
    const sets = keys.map((k, i) => `${columns[k]} = $${i + 3}`);
    const r = await pool.query(
      `update services set ${sets.join(', ')} where id = $1 and business_id = $2`,
      [req.params.id, req.businessId, ...keys.map((k) => f[k])]);
    if (!r.rowCount) throw new HttpError(404, 'service_not_found');
    res.json({ ok: true });
  }));

  owner.get('/working-hours', h(async (req, res) => {
    const rows = await query(
      `select weekday, to_char(start_time, 'HH24:MI') as start, to_char(end_time, 'HH24:MI') as "end"
         from working_hours where business_id = $1 order by weekday, start_time`, [req.businessId]);
    res.json({ workingHours: rows });
  }));

  // Replaces the whole weekly schedule. Several rows a day make breaks.
  owner.put('/working-hours', h(async (req, res) => {
    const rows = req.body?.workingHours;
    if (!Array.isArray(rows) || rows.length > 50) throw bad('invalid_working_hours');
    for (const r of rows) {
      if (!isInt(r?.weekday, 0, 6) || !TIME_RE.test(r.start) || !TIME_RE.test(r.end) || r.end <= r.start) {
        throw bad('invalid_working_hours');
      }
    }
    await tx(async (c) => {
      await c.query('delete from working_hours where business_id = $1', [req.businessId]);
      for (const r of rows) {
        await c.query(
          `insert into working_hours (business_id, weekday, start_time, end_time) values ($1, $2, $3, $4)`,
          [req.businessId, r.weekday, r.start, r.end]);
      }
    });
    res.json({ ok: true });
  }));

  owner.get('/time-off', h(async (req, res) => {
    const rows = await query(
      `select id, starts_at as "startsAt", ends_at as "endsAt", reason
         from time_off where business_id = $1 and ends_at > now() order by starts_at`, [req.businessId]);
    res.json({ timeOff: rows });
  }));

  // Time off blocks new slots. It does not cancel bookings already made.
  owner.post('/time-off', h(async (req, res) => {
    const { startsAt, endsAt, reason } = req.body ?? {};
    const s = parseInstant(startsAt);
    const e = parseInstant(endsAt);
    if (!s || !e || e <= s) throw bad('invalid_range');
    if (reason !== undefined && !isText(reason, 0, 200)) throw bad('invalid_reason');
    const [row] = await query(
      'insert into time_off (business_id, starts_at, ends_at, reason) values ($1, $2, $3, $4) returning id',
      [req.businessId, s, e, reason ?? null]);
    res.status(201).json({ id: row.id });
  }));

  owner.delete('/time-off/:id', h(async (req, res) => {
    if (!isUuid(req.params.id)) throw new HttpError(404, 'not_found');
    const r = await pool.query('delete from time_off where id = $1 and business_id = $2',
      [req.params.id, req.businessId]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    res.json({ ok: true });
  }));

  app.use('/api/owner', owner);

  // ------------------------------------------------------------- pages

  const page = (file) => (_req, res) => res.sendFile(path.join(PUBLIC_DIR, file));
  app.use(express.static(PUBLIC_DIR, {
    index: false,
    setHeaders: (res, file) => {
      if (file.endsWith('.woff2')) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get('/shared/phone.js', (_req, res) => res.type('js').sendFile(PHONE_MODULE)); // one phone rule for server and browser
  app.get('/', page('index.html'));
  app.get('/owner', page('owner.html'));
  app.get('/b/:slug', page('book.html'));
  app.get('/manage/:token', page('manage.html'));

  // ------------------------------------------------------------ errors

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.code });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    if (err.code === 'P0001' && DOMAIN_ERRORS[err.message]) {
      return res.status(DOMAIN_ERRORS[err.message]).json({ error: err.message });
    }
    if (err.code === '22P02' || err.code === '22007' || err.code === '22008') {
      return res.status(400).json({ error: 'invalid_input' });
    }
    console.error(err);
    res.status(500).json({ error: 'internal_error' });
  });

  return app;
}
