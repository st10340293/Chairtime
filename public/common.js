// Shared helpers for all pages. No framework, no build step.
// Every piece of user text goes through textContent (see h), never innerHTML.

export const BRAND = 'Chairtime'; // brand name, change here only (also index.html, README)
export const TZ = 'Africa/Johannesburg';

// ---------------------------------------------------------------- DOM

let uid = 0;

/** h('div', {class: 'x', onclick: fn}, 'text', childNode, [more]) */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') value = v; // set after children so <select> works
    else if (k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = Boolean(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  if (value !== undefined) el.value = value;
  return el;
}

function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

export function mount(root, ...kids) {
  root.replaceChildren();
  append(root, kids);
}

// Icons are authored constants, one stroke style. Safe to set as markup.
const PATHS = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 8l11 9M8.5 16l11-9"/>',
  logout: '<path d="M10 4H6a2 2 0 00-2 2v12a2 2 0 002 2h4M15 8l4 4-4 4M19 12H9"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
  polish: '<rect x="7" y="11" width="10" height="10" rx="2.5"/><path d="M9.5 11V8h5v3M11 8V3.5h2V8"/>',
  brush: '<path d="M19 3l2 2-8.5 8.5-2-2z"/><path d="M10.5 11.5c-3 0-4.5 2-4.5 4.2 0 1.6-.8 2.6-2 3.3 3.2 1.2 8 .6 8.5-3.5"/>',
  palette: '<path d="M12 3a9 9 0 100 18c1.4 0 2-1 1.5-2-.6-1.2.1-2.5 1.5-2.5H17a4 4 0 004-4c0-5-4-9.5-9-9.5z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>',
};

// ------------------------------------------------------------- styles

/** The looks a shop can pick. Visuals live in themes.css; this is names and small copy differences. */
export const STYLES = [
  { id: 'barber', name: 'Barbershop', blurb: 'Dark leather and brass, bold capitals', icon: 'scissors', example: 'Skin fade', theme: '#14120f' },
  { id: 'salon', name: 'Hair salon', blurb: 'Warm ivory, clay, elegant serif', icon: 'scissors', example: 'Silk press', theme: '#f7f3ec' },
  { id: 'nails', name: 'Nail shop', blurb: 'Soft blush, berry, rounded and playful', icon: 'polish', example: 'Gel manicure', theme: '#fdf5f3' },
  { id: 'makeup', name: 'Makeup artist', blurb: 'Paper white, black ink, fine lines', icon: 'brush', example: 'Bridal makeup', theme: '#fbf9f6' },
];
const NEUTRAL_THEME = '#f5f4f0';

export const styleInfo = (id) => STYLES.find((s) => s.id === id) ?? STYLES[0];

/** Wear a shop style. Pass null for the neutral look (login, unknown shop). */
export function applyStyle(id) {
  const root = document.documentElement;
  const known = STYLES.find((s) => s.id === id);
  if (known) root.dataset.style = known.id; else delete root.dataset.style;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', known ? known.theme : NEUTRAL_THEME);
}

/** Four progress segments. Decorative: the sections themselves carry the meaning. */
export function steps() {
  const el = h('div', { class: 'steps', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
  return { el, set(done) { [...el.children].forEach((c, i) => c.classList.toggle('on', i < done)); } };
}

/**
 * Shrink a photo in the browser before upload: centre-crop to the wanted shape, then JPEG.
 * Cover is 16:9 and 1280px wide, logo is a 256px square. Keeps uploads small on mobile data.
 */
export async function prepareImage(file, kind) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new ApiError(400, 'invalid_image');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new ApiError(400, 'invalid_image'); }
  const [w, h2] = kind === 'logo' ? [256, 256] : [1280, 720];
  const ratio = w / h2;
  let sw = bmp.width, sh = bmp.height;
  if (sw / sh > ratio) sw = Math.round(sh * ratio); else sh = Math.round(sw / ratio);
  const sx = Math.round((bmp.width - sw) / 2), sy = Math.round((bmp.height - sh) / 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(w, sw); canvas.height = Math.round(canvas.width / ratio);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); // flatten transparent PNGs
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
  if (!blob) throw new ApiError(400, 'invalid_image');
  return blob;
}

/** Small bar for ticket and manage pages: logo and shop name. */
export function shopBar(shop) {
  return h('div', { class: 'row shop-bar' }, logo(shop, true), h('span', { class: 'brand' }, shop.name));
}

/** URL of a shop image. The version number busts the cache after a change. */
export const imageUrl = (slug, kind, version) => `/api/b/${encodeURIComponent(slug)}/img/${kind}?v=${version}`;

const initials = (name) => (name.match(/[\p{L}\p{N}]+/gu) ?? ['?']).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Round logo, or the shop's initials when there is none. */
export function logo(shop, small = false) {
  const el = h('span', { class: `logo${small ? ' sm' : ''}`, 'aria-hidden': 'true' });
  if (shop.images?.logo) el.append(h('img', { src: imageUrl(shop.slug, 'logo', shop.images.logo), alt: '', width: 76, height: 76 }));
  else el.textContent = initials(shop.name);
  return el;
}

/** Top of a client page: cover photo (or a soft colour), logo, name, phone. */
export function shopHero(shop) {
  const cover = h('div', { class: `hero-cover${shop.images?.cover ? '' : ' plain'}` },
    shop.images?.cover
      ? h('img', { src: imageUrl(shop.slug, 'cover', shop.images.cover), alt: '', width: 640, height: 360, fetchpriority: 'high' })
      : null);
  return h('header', { class: 'hero' }, cover,
    h('div', { class: 'hero-id' }, logo(shop),
      h('div', { class: 'hero-text' },
        h('h1', null, shop.name),
        shop.phone ? h('a', { class: 'phone-link', href: `tel:${shop.phone}` }, icon('phone'), prettyPhone(shop.phone)) : null)));
}

export function icon(name) {
  const s = document.createElement('span');
  s.className = 'icon';
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24" focusable="false">${PATHS[name]}</svg>`;
  return s;
}

// ------------------------------------------------------------ feedback

export function toast(message, kind = 'ok') {
  let box = document.getElementById('toasts');
  if (!box) {
    box = h('div', { id: 'toasts', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const t = h('p', { class: `toast ${kind}` }, icon(kind === 'ok' ? 'check' : 'alert'), message);
  box.append(t);
  setTimeout(() => t.remove(), 4500);
}

/** Labelled field with helper text and an error slot. input is built by the caller. */
export function field(label, input, hint) {
  const id = `f${++uid}`;
  input.id = id;
  input.setAttribute('aria-describedby', `${hint ? `${id}-hint ` : ''}${id}-err`);
  return h('div', { class: 'field' },
    h('label', { for: id }, label),
    input,
    hint ? h('p', { class: 'field-hint', id: `${id}-hint` }, hint) : null,
    h('p', { class: 'field-error', id: `${id}-err` }));
}

export function setFieldError(input, message) {
  document.getElementById(`${input.id}-err`).textContent = message || '';
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

export function focusHeading(root = document) {
  const el = root.querySelector('h1');
  if (el) {
    el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  }
}

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ----------------------------------------------------------------- API

export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export async function api(path, { method = 'GET', body, raw, token } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(raw ? { 'Content-Type': raw.type } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new ApiError(0, 'network_error');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'server_error');
  return data;
}

const ERROR_TEXT = {
  network_error: 'No connection. Check your data and try again.',
  server_error: 'Something went wrong on our side. Try again in a moment.',
  internal_error: 'Something went wrong on our side. Try again in a moment.',
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  slot_taken: 'That time was just taken. Pick another time.',
  consent_required: 'Please tick the box to agree to text messages.',
  invalid_phone: 'Enter a South African phone number, like 082 123 4567.',
  invalid_name: 'Enter a name.',
  outside_booking_window: 'That time is no longer open for booking. Pick another.',
  in_the_past: 'That time has already passed.',
  past_cancel_cutoff: 'It is too close to the appointment to cancel online.',
  booking_not_found: 'We could not find that booking.',
  business_not_found: 'We could not find that shop.',
  service_not_found: 'That service is no longer available.',
  invalid_credentials: 'Email or password is wrong.',
  email_taken: 'That email already has an account. Try logging in.',
  slug_taken: 'That link name is taken. Try another.',
  invalid_slug: 'Use 3 to 41 lowercase letters, numbers or dashes.',
  invalid_style: 'Choose one of the looks.',
  invalid_image: 'Use a JPG, PNG or WebP photo.',
  too_large: 'That photo is too big. Try a smaller one.',
  invalid_email: 'Enter a valid email address.',
  weak_password: 'Password must be at least 8 characters.',
  invalid_business_name: 'Enter your shop name.',
  invalid_range: 'The end must be after the start.',
  invalid_working_hours: 'Check your hours: closing must be after opening.',
  invalid_duration: 'Pick a duration in 15 minute steps.',
  invalid_price: 'Enter a valid price.',
  unauthorized: 'Please log in again.',
};

export const errorText = (e) => ERROR_TEXT[e?.code] ?? ERROR_TEXT.server_error;

// ------------------------------------------------------------- formats

const fmt = (opts, tz = TZ) => new Intl.DateTimeFormat('en-ZA', { ...opts, timeZone: tz });
const timeFmt = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const longFmt = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }); // YYYY-MM-DD
const rand = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' });

export const fmtTime = (iso) => timeFmt.format(new Date(iso));
export const fmtLongDate = (iso) => longFmt.format(new Date(iso));
export const fmtShortDate = (iso) => shortFmt.format(new Date(iso));
export const money = (cents) => rand.format(cents / 100);

/** Local (Johannesburg) date as YYYY-MM-DD, N days from today. */
export const localDate = (offsetDays = 0) => dayFmt.format(new Date(Date.now() + offsetDays * 86_400_000));

/** Add days to a YYYY-MM-DD string. */
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Parts for a date chip: { dow: 'Mon', day: '14', mon: 'Dec' } */
export function dateParts(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const f = (o) => new Intl.DateTimeFormat('en-ZA', { ...o, timeZone: 'UTC' }).format(d);
  return { dow: f({ weekday: 'short' }), day: f({ day: 'numeric' }), mon: f({ month: 'short' }) };
}

export const longDateFromStr = (dateStr) =>
  new Intl.DateTimeFormat('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${dateStr}T12:00:00Z`));

/** Local date + HH:MM (Johannesburg, UTC+2 all year) to a UTC ISO string. */
export const toIso = (dateStr, hhmm) => new Date(`${dateStr}T${hhmm}:00+02:00`).toISOString();

/** '+27821234567' to '082 123 4567' */
export const prettyPhone = (e164) =>
  e164 && /^\+27\d{9}$/.test(e164) ? `0${e164.slice(3, 5)} ${e164.slice(5, 8)} ${e164.slice(8)}` : e164 ?? '';

const STATUS = {
  confirmed: ['Confirmed', 'check', 'ok'],
  completed: ['Done', 'check', 'neutral'],
  cancelled: ['Cancelled', 'x', 'danger'],
  no_show: ['No-show', 'clock', 'warn'],
};

export function statusChip(status) {
  const [label, ic, tone] = STATUS[status] ?? [status, 'clock', 'neutral'];
  return h('span', { class: `chip-status ${tone}` }, icon(ic), label);
}
