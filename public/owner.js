import {
  api, h, mount, icon, field, setFieldError, toast, errorText, focusHeading,
  BRAND, money, fmtTime, fmtShortDate, localDate, addDays, longDateFromStr, toIso, prettyPhone, statusChip,
  STYLES, styleInfo, applyStyle, logo, imageUrl, prepareImage,
} from './common.js';
import { normalisePhone } from '/shared/phone.js';

const app = document.getElementById('app');
const KEY = 'chairtime.token';
const store = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* private mode */ } },
};

const S = { token: store.get(), shop: null, tab: 'bookings', date: localDate(0) };

start();

// --------------------------------------------------------------- session

async function call(path, opts) {
  try {
    return await api(path, { ...opts, token: S.token });
  } catch (e) {
    if (e.status === 401) logout();
    throw e;
  }
}

/** The login and sign up pages use a full-width split layout; the dashboard is a narrow column. */
function setShell(kind) {
  app.className = kind === 'auth' ? 'auth' : 'page wide has-tabs';
}

window.addEventListener('hashchange', () => { if (!S.token) showAuth(authMode()); });

function authMode() {
  return location.hash === '#signup' ? 'register' : 'login';
}

function logout() {
  store.set(null);
  S.token = null;
  S.shop = null;
  showAuth('login');
}

async function start() {
  if (!S.token) return showAuth(authMode());
  try {
    S.shop = await call('/api/owner/shop');
  } catch (e) {
    if (e.status === 401) return;
    setShell('page');
    mount(app,
      h('h1', null, 'Could not load your shop'),
      h('p', { class: 'muted' }, errorText(e)),
      h('p', { class: 'submit-row' }, h('button', { class: 'btn secondary', onclick: start }, 'Try again')));
    return focusHeading(app);
  }
  applyStyle(S.shop.style);
  showApp();
}

// ------------------------------------------------------------------ auth

/** Radio cards for the four looks. Choosing one wears it straight away, so the owner sees the result. */
function stylePicker(current, onPick) {
  const labels = STYLES.map((st) => h('label', { class: `choice pick${st.id === current ? ' is-selected' : ''}` },
    h('input', { type: 'radio', name: 'style', value: st.id, checked: st.id === current,
      onchange: () => {
        for (const l of labels) l.classList.toggle('is-selected', l.querySelector('input').checked);
        applyStyle(st.id);
        onPick(st.id);
      } }),
    h('span', { class: 'sw', 'data-for': st.id, 'aria-hidden': 'true' }),
    h('span', { class: 'choice-main' },
      h('span', { class: 'choice-title' }, st.name),
      h('span', { class: 'choice-sub' }, st.blurb))));
  return h('fieldset', { class: 'picker' }, h('legend', null, 'Pick a look'), labels);
}

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41).replace(/-+$/, '');

function showAuth(mode) {
  const registering = mode === 'register';
  document.title = registering ? `Create your booking page · ${BRAND}` : `Log in · ${BRAND}`;
  applyStyle(null);
  setShell('auth');
  try { history.replaceState(null, '', registering ? '#signup' : location.pathname); } catch { /* ignore */ }
  let chosenStyle = null;
  const pickErr = h('p', { class: 'field-error', role: 'alert' });
  const picker = stylePicker(null, (id) => { chosenStyle = id; pickErr.textContent = ''; });

  const shopName = h('input', { type: 'text', autocomplete: 'organization', autocapitalize: 'words' });
  const slug = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
  const phone = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '082 123 4567' });
  const email = h('input', { type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'none' });
  const password = h('input', { type: 'password', autocomplete: registering ? 'new-password' : 'current-password' });
  const show = h('input', { type: 'checkbox', onchange: (e) => { password.type = e.target.checked ? 'text' : 'password'; } });
  const formError = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, registering ? 'Create my booking page' : 'Log in');

  let slugTouched = false;
  const slugField = field('Booking link name', slug, null);
  const preview = h('p', { class: 'field-hint' });
  const updatePreview = () => { preview.textContent = `${location.origin}/b/${slug.value || 'your-shop'}`; };
  slug.addEventListener('input', () => { slugTouched = true; updatePreview(); });
  shopName.addEventListener('input', () => { if (!slugTouched) { slug.value = slugify(shopName.value); updatePreview(); } });
  updatePreview();

  const fields = [
    [shopName, 'Shop name', (v) => (v.trim() ? '' : errorText({ code: 'invalid_business_name' }))],
    [slug, null, (v) => (/^[a-z0-9][a-z0-9-]{2,40}$/.test(v) ? '' : errorText({ code: 'invalid_slug' }))],
    [phone, 'Shop phone (optional)', (v) => (!v.trim() || normalisePhone(v) ? '' : errorText({ code: 'invalid_phone' }))],
    [email, 'Email', (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? '' : errorText({ code: 'invalid_email' }))],
    [password, 'Password', (v) => (registering ? (v.length >= 8 ? '' : errorText({ code: 'weak_password' })) : (v ? '' : 'Enter your password.'))],
  ].filter(([input]) => registering || input === email || input === password);

  const nodes = fields.map(([input, label]) =>
    input === slug ? [slugField, preview] : [field(label ?? 'Email', input, input === password && registering ? 'At least 8 characters.' : null)]);
  const byInput = new Map(fields.map(([input, , check]) => [input, check]));

  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    formError.textContent = '';
    if (registering && !chosenStyle) {
      pickErr.textContent = 'Choose the look for your booking page. You can change it later.';
      return picker.querySelector('input').focus();
    }
    let firstBad = null;
    for (const [input, check] of byInput) {
      const msg = check(input.value);
      setFieldError(input, msg);
      if (msg && !firstBad) firstBad = input;
    }
    if (firstBad) return firstBad.focus();

    submit.disabled = true;
    submit.textContent = registering ? 'Creating…' : 'Logging in…';
    try {
      const body = registering
        ? { email: email.value.trim(), password: password.value, businessName: shopName.value.trim(), slug: slug.value, phone: phone.value.trim() || undefined, style: chosenStyle }
        : { email: email.value.trim(), password: password.value };
      const res = await api(registering ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
      S.token = res.token;
      store.set(res.token);
      await start();
    } catch (err) {
      submit.disabled = false;
      submit.textContent = registering ? 'Create my booking page' : 'Log in';
      const target = { email_taken: email, slug_taken: slug, invalid_slug: slug, invalid_email: email, weak_password: password }[err.code];
      if (target) { setFieldError(target, errorText(err)); target.focus(); } else formError.textContent = errorText(err);
    }
  } },
    registering
      ? [
        h('fieldset', { class: 'group' }, h('legend', null, 'Your shop'), ...nodes.slice(0, 3).flat()),
        h('div', { class: 'group' }, picker, pickErr),
        h('fieldset', { class: 'group' }, h('legend', null, 'Your login'), ...nodes.slice(3).flat()),
      ]
      : nodes.flat(),
    h('label', { class: 'check' }, show, h('span', null, 'Show password')),
    formError,
    h('div', { class: 'submit-row' }, submit));

  const pics = ['barber', 'salon', 'nails', 'makeup'];
  mount(app,
    h('aside', { class: 'auth-art' },
      h('a', { class: 'wordmark', href: '/', 'aria-label': `${BRAND} home` }, h('img', { src: '/logo-mark.svg', alt: '', width: 32, height: 32 }), BRAND),
      h('div', { class: 'auth-pics', 'aria-hidden': 'true' },
        pics.map((n) => h('img', { src: `/img/${n}.webp`, alt: '', width: 1280, height: 720, loading: 'lazy' }))),
      h('ul', { class: 'auth-points' },
        h('li', null, 'One link for your clients to book you'),
        h('li', null, 'A booked time cannot be booked twice'),
        h('li', null, 'Prices in rand, times in South African time'))),
    h('section', { class: 'auth-panel' },
      h('a', { class: 'auth-back', href: '/' }, '← Back to home'),
      h('h1', null, registering ? 'Create your booking page' : 'Welcome back'),
      h('p', { class: 'muted lede' }, registering
        ? 'A few details, then your link is ready to share. You can change everything later.'
        : 'Log in to see today’s bookings.'),
      form,
      h('p', { class: 'switch' },
        registering ? 'Already have a shop? ' : 'New here? ',
        h('button', { class: 'btn linkish', type: 'button', onclick: () => showAuth(registering ? 'login' : 'register') },
          registering ? 'Log in' : 'Create your booking page'))));
  (registering ? shopName : email).focus();
}

// ----------------------------------------------------------------- shell

const TABS = [
  ['bookings', 'Bookings', 'calendar', bookingsView],
  ['services', 'Services', 'scissors', servicesView],
  ['hours', 'Hours', 'clock', hoursView],
  ['look', 'Look', 'palette', lookView],
];

function showApp() {
  setShell('page');
  document.title = `${S.shop.name} · ${BRAND}`;
  const view = h('div');
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Sections' },
    TABS.map(([id, label, ic]) => h('button', { type: 'button', 'data-tab': id, onclick: () => go(id) },
      icon(id === 'services' ? styleInfo(S.shop.style).icon : ic), label)));
  mount(app,
    h('header', { class: 'topbar' },
      (S.brand = h('span', { class: 'brand' }, logo(S.shop, true), h('span', null, S.shop.name))),
      h('button', { class: 'btn secondary small', onclick: logout }, icon('logout'), 'Log out')),
    nav, view);
  S.view = view;
  S.nav = nav;
  go(S.tab);
}

function go(tab) {
  S.tab = tab;
  for (const b of S.nav.querySelectorAll('button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  const render = TABS.find(([id]) => id === tab)[3];
  render(S.view).then(() => focusHeading(S.view));
}

// ------------------------------------------------------------------ look

async function lookView(view) {
  const shareUrl = `${location.origin}/b/${S.shop.slug}`;
  const picker = stylePicker(S.shop.style, async (id) => {
    const before = S.shop.style;
    S.shop.style = id;
    S.nav.querySelector('[data-tab="services"] .icon')?.replaceWith(icon(styleInfo(id).icon));
    try {
      await call('/api/owner/shop', { method: 'PATCH', body: { style: id } });
      toast('Look updated');
    } catch (e) {
      S.shop.style = before;
      applyStyle(before);
      S.nav.querySelector('[data-tab="services"] .icon')?.replaceWith(icon(styleInfo(before).icon));
      toast(errorText(e), 'err');
      go('look');
    }
  });
  mount(view,
    h('h1', null, 'Look'),
    h('p', { class: 'muted' }, 'This is how your booking page, your clients’ tickets and this dashboard look. A change shows up for clients straight away.'),
    h('section', { class: 'submit-row', 'aria-labelledby': 'h-photos' },
      h('h2', { id: 'h-photos' }, 'Your photos'),
      h('div', { class: 'panel' },
        photoSlot('cover', 'Cover photo', 'Your best work or your shop front. Wide photos work best.'),
        photoSlot('logo', 'Logo', 'A square picture. It is shown as a circle.'))),
    h('div', { class: 'submit-row' }, picker),
    h('p', { class: 'submit-row' },
      h('a', { class: 'btn secondary', href: shareUrl, target: '_blank', rel: 'noopener' }, 'See your booking page')));
}

/** One upload row: preview, add/change, remove. The browser shrinks the photo first. */
function photoSlot(kind, label, hint) {
  const preview = h('div', { class: `photo-preview ${kind}` });
  const actions = h('div', { class: 'photo-actions' });
  const status = h('p', { class: 'field-hint', role: 'status' });
  const draw = () => {
    const v = S.shop.images?.[kind];
    preview.replaceChildren(v ? h('img', { src: imageUrl(S.shop.slug, kind, v), alt: `${label} preview` }) : 'None yet');
    actions.replaceChildren(
      h('label', { class: 'btn secondary small file-btn' }, v ? 'Change' : 'Add photo',
        h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-label': `${v ? 'Change' : 'Add'} ${label.toLowerCase()}`, onchange: pick })),
      v ? h('button', { type: 'button', class: 'btn danger small', onclick: remove }, icon('x'), 'Remove') : null);
  };
  const done = (images, msg) => {
    S.shop.images = images;
    if (kind === 'logo') S.brand?.querySelector('.logo')?.replaceWith(logo(S.shop, true));
    status.textContent = '';
    draw();
    toast(msg);
  };
  async function pick(ev) {
    const file = ev.target.files?.[0];
    if (!file) return;
    status.textContent = 'Saving…';
    try {
      const blob = await prepareImage(file, kind);
      const r = await call(`/api/owner/shop/image/${kind}`, { method: 'PUT', raw: blob });
      done(r.images, `${label} saved`);
    } catch (e) {
      status.textContent = '';
      draw();
      toast(errorText(e), 'err');
    }
  }
  async function remove() {
    try {
      const r = await call(`/api/owner/shop/image/${kind}`, { method: 'DELETE' });
      done(r.images, `${label} removed`);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  }
  draw();
  return h('div', { class: 'photo-slot' }, preview,
    h('div', { class: 'grow' }, h('p', { class: 'choice-title' }, label), h('p', { class: 'field-hint' }, hint), actions, status));
}

// -------------------------------------------------------------- bookings

async function bookingsView(view) {
  const shareUrl = `${location.origin}/b/${S.shop.slug}`;
  const list = h('div', { 'aria-live': 'polite' });
  const label = h('span', { class: 'label' });
  const todayBtn = h('button', { class: 'btn secondary small', onclick: () => setDate(localDate(0)) }, 'Today');
  const walkin = h('div');
  const setup = h('div');
  let request = 0;

  const setDate = (d) => { S.date = d; refresh(); };

  const copy = h('button', { class: 'btn secondary small', onclick: async () => {
    try { await navigator.clipboard.writeText(shareUrl); toast('Link copied'); } catch { toast('Could not copy. Select the link and copy it.', 'err'); }
  } }, icon('copy'), 'Copy');

  mount(view,
    h('h1', null, 'Bookings'),
    h('div', { class: 'panel' },
      h('p', { class: 'muted' }, 'Your booking link. Send it to clients or put it in your Instagram bio.'),
      h('div', { class: 'link-box submit-row' },
        h('code', null, shareUrl), copy,
        h('a', { class: 'btn secondary small', href: shareUrl, target: '_blank', rel: 'noopener' }, 'Open'))),
    setup,
    h('div', { class: 'datebar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Previous day', onclick: () => setDate(addDays(S.date, -1)) }, icon('left')),
      label,
      h('button', { class: 'icon-btn', 'aria-label': 'Next day', onclick: () => setDate(addDays(S.date, 1)) }, icon('right'))),
    h('div', { class: 'row between wrap' }, todayBtn,
      h('button', { class: 'btn primary small', onclick: () => openWalkin() }, icon('plus'), 'Add booking')),
    walkin,
    h('div', { class: 'submit-row' }, list));

  checkSetup();
  await refresh();

  async function checkSetup() {
    try {
      const [{ services }, { workingHours }] = await Promise.all([call('/api/owner/services'), call('/api/owner/working-hours')]);
      const hasService = services.some((s) => s.active);
      const hasHours = workingHours.length > 0;
      if (hasService && hasHours) return mount(setup);
      const step = (done, text, tab) => h('li', { class: 'row' },
        h('span', { class: done ? 'chip-status ok' : 'chip-status warn' }, icon(done ? 'check' : 'alert'), done ? 'Done' : 'To do'),
        done ? text : h('button', { class: 'btn linkish', onclick: () => go(tab) }, text));
      mount(setup,
        h('div', { class: 'panel' },
          h('h2', null, 'Before clients can book'),
          h('ul', { class: 'stack' },
            step(hasService, 'Add a service', 'services'),
            step(hasHours, 'Set your opening hours', 'hours'))));
    } catch { /* the bookings list shows its own error */ }
  }

  async function refresh() {
    const mine = ++request;
    const today = localDate(0);
    label.textContent = `${S.date === today ? 'Today, ' : ''}${fmtShortDate(`${S.date}T12:00:00Z`)}`;
    todayBtn.hidden = S.date === today;
    mount(list, h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading bookings' }));
    let bookings;
    try {
      ({ bookings } = await call(`/api/owner/bookings?date=${S.date}`));
    } catch (e) {
      if (mine !== request) return;
      mount(list, h('p', { class: 'form-error', role: 'alert' }, errorText(e)),
        h('button', { class: 'btn secondary', onclick: refresh }, 'Try again'));
      return;
    }
    if (mine !== request) return;
    if (!bookings.length) {
      mount(list, h('div', { class: 'empty' },
        h('h2', null, 'No bookings this day'),
        h('p', null, S.date >= today ? 'Share your link above, or add a booking yourself.' : 'Nothing was booked on this day.')));
      return;
    }
    mount(list, bookings.map(card));
  }

  function card(b) {
    const closed = b.status !== 'confirmed';
    return h('article', { class: `booking${closed ? ' is-closed' : ''}` },
      h('div', { class: 'booking-head' },
        h('div', { class: 'booking-time' }, fmtTime(b.startsAt)),
        h('div', { class: 'grow' },
          h('p', { class: 'booking-name' }, b.clientName),
          h('p', { class: 'booking-meta' }, b.service, b.source === 'manual' ? ' · added by you' : ''),
          h('p', { class: 'booking-meta' }, h('a', { href: `tel:${b.clientPhone}` }, prettyPhone(b.clientPhone))),
          b.clientNoShows > 0
            ? h('p', { class: 'booking-meta' }, `${b.clientNoShows} previous no-show${b.clientNoShows > 1 ? 's' : ''}`)
            : null),
        statusChip(b.status)),
      closed ? null : actions(b));
  }

  /** Every status change is final, so each one asks once, inline. */
  function actions(b) {
    const row = h('div', { class: 'booking-actions' });
    const base = () => mount(row,
      h('button', { class: 'btn secondary small', onclick: () => ask('completed', 'Mark as done?', 'Yes, done', 'Booking marked done') }, icon('check'), 'Done'),
      h('button', { class: 'btn secondary small', onclick: () => ask('no_show', 'Mark as no-show?', 'Yes, no-show', 'Marked as no-show') }, icon('clock'), 'No-show'),
      h('button', { class: 'btn danger small', onclick: () => ask('cancelled', 'Cancel this booking?', 'Yes, cancel', 'Booking cancelled') }, icon('x'), 'Cancel'));
    const ask = (status, question, yesLabel, done) => {
      const yes = h('button', { class: `btn small ${status === 'cancelled' ? 'solid-danger' : 'primary'}`, onclick: async () => {
        yes.disabled = true;
        try {
          await call(`/api/owner/bookings/${b.id}`, { method: 'PATCH', body: { status } });
          toast(done);
          refresh();
        } catch (e) {
          yes.disabled = false;
          toast(errorText(e), 'err');
        }
      } }, yesLabel);
      const back = h('button', { class: 'btn secondary small', onclick: base }, 'Back');
      mount(row, h('p', { class: 'confirm-text', role: 'alert' }, question), yes, back);
      back.focus();
    };
    base();
    return row;
  }

  async function openWalkin() {
    if (walkin.firstChild) return mount(walkin);
    let services;
    try {
      ({ services } = await call('/api/owner/services'));
    } catch (e) { return toast(errorText(e), 'err'); }
    services = services.filter((s) => s.active);
    if (!services.length) {
      mount(walkin, h('p', { class: 'form-error', role: 'alert' }, 'Add a service first, then you can add bookings.'));
      return;
    }
    const service = h('select', null, services.map((s) => h('option', { value: s.id }, `${s.name} (${s.durationMin} min)`)));
    const nextQuarter = fmtTime(new Date(Math.ceil(Date.now() / 900_000) * 900_000));
    const time = h('input', { type: 'time', step: '900', value: S.date === localDate(0) ? nextQuarter : '09:00' });
    const name = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'words' });
    const phone = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '082 123 4567' });
    const consent = h('input', { type: 'checkbox' });
    const formError = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn primary block', type: 'submit' }, 'Add booking');

    mount(walkin, h('form', { class: 'panel submit-row', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const checks = [
        [name, name.value.trim() ? '' : 'Enter the client’s name.'],
        [phone, normalisePhone(phone.value) ? '' : errorText({ code: 'invalid_phone' })],
        [time, time.value ? '' : 'Pick a time.'],
      ];
      let bad = null;
      for (const [input, msg] of checks) { setFieldError(input, msg); if (msg && !bad) bad = input; }
      if (!consent.checked) formError.textContent = 'Tick the box to confirm the client agreed to text messages.';
      if (bad) return bad.focus();
      if (!consent.checked) return consent.focus();
      submit.disabled = true;
      try {
        await call('/api/owner/bookings', { method: 'POST', body: {
          serviceId: service.value, startsAt: toIso(S.date, time.value), name: name.value.trim(), phone: phone.value, consent: true,
        } });
        toast('Booking added');
        mount(walkin);
        refresh();
      } catch (err) {
        submit.disabled = false;
        formError.textContent = err.code === 'slot_taken' ? 'That time clashes with another booking.' : errorText(err);
      }
    } },
      h('h2', null, `Add booking for ${longDateFromStr(S.date)}`),
      field('Service', service),
      field('Time', time),
      field('Client name', name),
      field('Client phone', phone),
      h('label', { class: 'check' }, consent, h('span', null, 'The client agreed to receive text messages about this booking.')),
      formError,
      h('div', { class: 'row wrap submit-row' }, submit,
        h('button', { class: 'btn secondary', type: 'button', onclick: () => mount(walkin) }, 'Cancel'))));
    name.focus();
  }
}

// -------------------------------------------------------------- services

const durationLabel = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

async function servicesView(view) {
  mount(view, h('h1', null, 'Services'), h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading services' }));
  let services;
  try {
    ({ services } = await call('/api/owner/services'));
  } catch (e) {
    return mount(view, h('h1', null, 'Services'), h('p', { class: 'form-error', role: 'alert' }, errorText(e)));
  }

  const list = h('div');
  const formHost = h('div', { class: 'submit-row' });
  mount(view,
    h('h1', null, 'Services'),
    h('p', { class: 'muted' }, 'What clients can book. Hidden services stay saved but clients cannot pick them.'),
    h('div', { class: 'submit-row' }, list),
    h('div', { class: 'submit-row' }, h('button', { class: 'btn primary', onclick: () => openForm(null) }, icon('plus'), 'Add service')),
    formHost);
  renderList();

  function renderList() {
    if (!services.length) {
      return mount(list, h('div', { class: 'empty' }, h('h2', null, 'No services yet'), h('p', null, 'Add your first one, like Haircut.')));
    }
    mount(list, services.map((s) =>
      h('div', { class: `list-item${s.active ? '' : ' is-off'}` },
        h('div', { class: 'grow' },
          h('p', { class: 'booking-name' }, s.name),
          h('p', { class: 'booking-meta num' },
            `${money(s.priceCents)} · ${durationLabel(s.durationMin)}${s.bufferMin ? ` + ${s.bufferMin} min buffer` : ''}${s.active ? '' : ' · hidden'}`)),
        h('button', { class: 'btn secondary small', onclick: () => openForm(s) }, 'Edit'),
        h('button', { class: 'btn secondary small', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            await call(`/api/owner/services/${s.id}`, { method: 'PATCH', body: { active: !s.active } });
            s.active = !s.active;
            renderList();
          } catch (err) { toast(errorText(err), 'err'); renderList(); }
        } }, s.active ? 'Hide' : 'Show'))));
  }

  function openForm(existing) {
    const name = h('input', { type: 'text', autocomplete: 'off', placeholder: `e.g. ${styleInfo(S.shop.style).example}`, value: existing?.name ?? '' });
    const price = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '120', value: existing ? String(existing.priceCents / 100) : '' });
    const durations = Array.from({ length: 16 }, (_, i) => (i + 1) * 15);
    const duration = h('select', { value: existing?.durationMin ?? 30 }, durations.map((m) => h('option', { value: m }, durationLabel(m))));
    const buffers = [0, 5, 10, 15, 20, 30];
    const buffer = h('select', { value: existing?.bufferMin ?? 0 }, buffers.map((m) => h('option', { value: m }, m ? `${m} min` : 'None')));
    const formError = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn primary', type: 'submit' }, existing ? 'Save changes' : 'Add service');

    mount(formHost, h('form', { class: 'panel', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const rands = Number(price.value.replace(',', '.').replace(/[^\d.]/g, ''));
      const checks = [
        [name, name.value.trim() ? '' : errorText({ code: 'invalid_business_name' }).replace('your shop', 'the service')],
        [price, price.value.trim() && Number.isFinite(rands) && rands >= 0 && rands <= 100000 ? '' : errorText({ code: 'invalid_price' })],
      ];
      let bad = null;
      for (const [input, msg] of checks) { setFieldError(input, msg); if (msg && !bad) bad = input; }
      if (bad) return bad.focus();
      const body = { name: name.value.trim(), priceCents: Math.round(rands * 100), durationMin: Number(duration.value), bufferMin: Number(buffer.value) };
      submit.disabled = true;
      try {
        await call(existing ? `/api/owner/services/${existing.id}` : '/api/owner/services', { method: existing ? 'PATCH' : 'POST', body });
        ({ services } = await call('/api/owner/services'));
        mount(formHost);
        renderList();
        toast(existing ? 'Service saved' : 'Service added');
      } catch (err) {
        submit.disabled = false;
        formError.textContent = errorText(err);
      }
    } },
      h('h2', null, existing ? 'Edit service' : 'New service'),
      field('Name', name),
      field('Price in rand', price),
      field('How long it takes', duration),
      field('Buffer after', buffer, 'Time to clean up before the next client.'),
      formError,
      h('div', { class: 'row wrap submit-row' }, submit,
        h('button', { class: 'btn secondary', type: 'button', onclick: () => mount(formHost) }, 'Cancel'))));
    name.focus();
    formHost.scrollIntoView({ block: 'nearest' });
  }
}

// ----------------------------------------------------------------- hours

const WEEK = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];

async function hoursView(view) {
  mount(view, h('h1', null, 'Hours'), h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading hours' }));
  let stored;
  let timeOff;
  try {
    [{ workingHours: stored }, { timeOff }] = await Promise.all([call('/api/owner/working-hours'), call('/api/owner/time-off')]);
  } catch (e) {
    return mount(view, h('h1', null, 'Hours'), h('p', { class: 'form-error', role: 'alert' }, errorText(e)));
  }

  // One model row per weekday: open, start, end and an optional break in the middle.
  const model = {};
  for (const [wd] of WEEK) {
    const wins = stored.filter((w) => w.weekday === wd).sort((a, b) => a.start.localeCompare(b.start));
    model[wd] = wins.length
      ? { open: true, start: wins[0].start, end: wins.at(-1).end, brk: wins.length > 1, bStart: wins[0].end, bEnd: wins[1]?.start ?? '13:00' }
      : { open: !stored.length && wd !== 0, start: '09:00', end: '17:00', brk: false, bStart: '12:00', bEnd: '13:00' };
  }

  const dayHost = {};
  const saveError = h('p', { class: 'form-error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn primary', onclick: save }, 'Save hours');

  const timeInput = (wd, key, aria) => h('input', {
    type: 'time', value: model[wd][key], 'aria-label': aria,
    onchange: (e) => { model[wd][key] = e.target.value; },
  });

  function renderDay(wd, name) {
    const m = model[wd];
    const open = h('input', { type: 'checkbox', checked: m.open, onchange: (e) => { m.open = e.target.checked; renderDay(wd, name); } });
    mount(dayHost[wd],
      h('label', { class: 'switch' }, open, `${name}${m.open ? '' : ' · closed'}`),
      m.open ? h('div', { class: 'times' }, timeInput(wd, 'start', `${name} opens`), 'to', timeInput(wd, 'end', `${name} closes`)) : null,
      m.open && m.brk
        ? h('div', { class: 'times break' }, timeInput(wd, 'bStart', `${name} break starts`), 'to', timeInput(wd, 'bEnd', `${name} break ends`))
        : null,
      m.open ? h('button', { class: 'btn linkish', type: 'button', onclick: () => { m.brk = !m.brk; renderDay(wd, name); } },
        m.brk ? 'Remove break' : 'Add a break (lunch)') : null);
  }

  const timeOffList = h('div');
  const toFrom = h('input', { type: 'datetime-local' });
  const toUntil = h('input', { type: 'datetime-local' });
  const toReason = h('input', { type: 'text', autocomplete: 'off', placeholder: 'Optional' });
  const toError = h('p', { class: 'form-error', role: 'alert' });

  mount(view,
    h('h1', null, 'Hours'),
    stored.length ? null : h('p', { class: 'form-error', role: 'status' }, icon('alert'), 'Not saved yet. Clients cannot book until you save your hours.'),
    h('div', { class: 'panel' },
      h('h2', null, 'Opening hours'),
      WEEK.map(([wd, name]) => (dayHost[wd] = h('div', { class: 'day-row' }))),
      saveError,
      h('div', { class: 'submit-row' }, saveBtn)),
    h('div', { class: 'panel' },
      h('h2', null, 'Time off'),
      h('p', { class: 'muted' }, 'Block out a holiday or a sick day. It hides those times from clients. It does not cancel bookings already made.'),
      h('div', { class: 'submit-row' }, timeOffList),
      h('form', { class: 'submit-row', novalidate: true, onsubmit: addTimeOff },
        field('From', toFrom), field('Until', toUntil), field('Reason', toReason), toError,
        h('div', { class: 'submit-row' }, h('button', { class: 'btn secondary', type: 'submit' }, icon('plus'), 'Add time off')))));
  for (const [wd, name] of WEEK) renderDay(wd, name);
  renderTimeOff();

  async function save() {
    saveError.textContent = '';
    const windows = [];
    for (const [wd, name] of WEEK) {
      const m = model[wd];
      if (!m.open) continue;
      const okRange = m.start && m.end && m.start < m.end;
      const okBreak = !m.brk || (m.bStart && m.bEnd && m.start < m.bStart && m.bStart < m.bEnd && m.bEnd < m.end);
      if (!okRange || !okBreak) {
        saveError.textContent = `${name}: ${m.brk && okRange ? 'the break must sit inside opening hours' : 'closing must be after opening'}.`;
        return;
      }
      if (m.brk) windows.push({ weekday: wd, start: m.start, end: m.bStart }, { weekday: wd, start: m.bEnd, end: m.end });
      else windows.push({ weekday: wd, start: m.start, end: m.end });
    }
    saveBtn.disabled = true;
    try {
      await call('/api/owner/working-hours', { method: 'PUT', body: { workingHours: windows } });
      toast('Hours saved');
      stored = windows;
      go('hours');
    } catch (e) {
      saveBtn.disabled = false;
      saveError.textContent = errorText(e);
    }
  }

  function renderTimeOff() {
    if (!timeOff.length) return mount(timeOffList, h('p', { class: 'muted' }, 'No time off coming up.'));
    mount(timeOffList, timeOff.map((t) =>
      h('div', { class: 'list-item' },
        h('div', { class: 'grow' },
          h('p', { class: 'booking-name num' }, `${fmtShortDate(t.startsAt)} ${fmtTime(t.startsAt)} to ${fmtShortDate(t.endsAt)} ${fmtTime(t.endsAt)}`),
          t.reason ? h('p', { class: 'booking-meta' }, t.reason) : null),
        h('button', { class: 'btn danger small', 'aria-label': `Remove time off starting ${fmtShortDate(t.startsAt)}`, onclick: async () => {
          try {
            await call(`/api/owner/time-off/${t.id}`, { method: 'DELETE' });
            timeOff = timeOff.filter((x) => x.id !== t.id);
            renderTimeOff();
          } catch (e) { toast(errorText(e), 'err'); }
        } }, 'Remove'))));
  }

  async function addTimeOff(e) {
    e.preventDefault();
    toError.textContent = '';
    if (!toFrom.value || !toUntil.value) { toError.textContent = 'Pick a start and an end.'; return; }
    const [d1, t1] = toFrom.value.split('T');
    const [d2, t2] = toUntil.value.split('T');
    try {
      const startsAt = toIso(d1, t1);
      const endsAt = toIso(d2, t2);
      if (endsAt <= startsAt) { toError.textContent = errorText({ code: 'invalid_range' }); return; }
      await call('/api/owner/time-off', { method: 'POST', body: { startsAt, endsAt, reason: toReason.value.trim() || undefined } });
      ({ timeOff } = await call('/api/owner/time-off'));
      toFrom.value = toUntil.value = toReason.value = '';
      renderTimeOff();
      toast('Time off added');
    } catch (err) { toError.textContent = errorText(err); }
  }
}
