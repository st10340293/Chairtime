import {
  api, h, mount, icon, field, setFieldError, toast, errorText, focusHeading, prefersReducedMotion, applyStyle, steps, shopHero, shopBar,
  BRAND, money, fmtTime, fmtLongDate, localDate, addDays, dateParts, longDateFromStr, prettyPhone,
} from './common.js';
import { normalisePhone } from '/shared/phone.js';

const slug = decodeURIComponent(location.pathname.split('/')[2] ?? '');
const app = document.getElementById('app');

const S = { shop: null, service: null, date: null, slot: null };
const draft = { name: '', phone: '', consent: false };
const progress = steps();
let slotRequest = 0;
const sec = {
  service: h('section', { 'aria-labelledby': 'h-service' }),
  day: h('section', { 'aria-labelledby': 'h-day', hidden: true }),
  time: h('section', { 'aria-labelledby': 'h-time', hidden: true }),
  form: h('section', { 'aria-labelledby': 'h-form', hidden: true }),
};

init();

async function init() {
  try {
    S.shop = await api(`/api/b/${encodeURIComponent(slug)}`);
  } catch (e) {
    return showProblem(e);
  }
  document.title = `Book at ${S.shop.name}`;
  applyStyle(S.shop.style);
  mount(app,
    shopHero(S.shop),
    progress.el,
    sec.service, sec.day, sec.time, sec.form,
    h('p', { class: 'foot' }, `Booking by ${BRAND}`));
  focusHeading(app);

  if (!S.shop.services.length) {
    mount(sec.service, h('p', { class: 'muted' }, 'This shop has not added any services yet. Please call them to book.'));
    return;
  }
  renderServices();
  if (S.shop.services.length === 1) pickService(S.shop.services[0]);
}

function showProblem(e) {
  const notFound = e.status === 404;
  mount(app,
    h('h1', null, notFound ? 'Shop not found' : 'Could not load this page'),
    h('p', { class: 'muted' }, notFound
      ? 'Check the link you were given. It may have a typo.'
      : errorText(e)),
    notFound ? null : h('p', null, h('button', { class: 'btn secondary', onclick: () => location.reload() }, 'Try again')));
  focusHeading(app);
}

// ------------------------------------------------------------- service

function renderServices() {
  mount(sec.service,
    h('h2', { id: 'h-service' }, 'Choose a service'),
    h('div', { role: 'radiogroup', 'aria-labelledby': 'h-service' },
      S.shop.services.map((s) =>
        h('label', { class: 'choice' },
          h('input', { type: 'radio', name: 'service', value: s.id, onchange: () => pickService(s) }),
          h('span', { class: 'choice-main' },
            h('span', { class: 'choice-title' }, s.name),
            h('span', { class: 'choice-sub' }, `${s.durationMin} min`)),
          h('span', { class: 'choice-price' }, money(s.priceCents))))));
}

/** Light the markers for what the client has done so far. */
function updateProgress() {
  const detailsDone = draft.name.trim() && normalisePhone(draft.phone) && draft.consent;
  progress.set(!S.service ? 0 : !S.slot ? 2 : detailsDone ? 4 : 3);
}

function pickService(service) {
  S.service = service;
  S.slot = null;
  updateProgress();
  markSelected(sec.service, '.choice', (input) => input.value === service.id);
  sec.form.hidden = true;
  renderDays();
  sec.day.hidden = false;
  pickDate(S.date ?? localDate(0));
}

// ----------------------------------------------------------------- day

function renderDays() {
  const days = Math.min(S.shop.horizonDays, 30);
  const first = localDate(0);
  mount(sec.day,
    h('h2', { id: 'h-day' }, 'Pick a day'),
    h('div', { class: 'chips', role: 'radiogroup', 'aria-labelledby': 'h-day' },
      Array.from({ length: days }, (_, i) => {
        const date = addDays(first, i);
        const p = dateParts(date);
        return h('label', { class: 'chip', 'data-date': date },
          h('input', { type: 'radio', name: 'day', value: date, 'aria-label': longDateFromStr(date), onchange: () => pickDate(date) }),
          h('span', { class: 'chip-dow' }, i === 0 ? 'Today' : p.dow),
          h('span', { class: 'chip-day' }, p.day),
          h('span', { class: 'chip-mon' }, p.mon));
      })));
}

function pickDate(date) {
  S.date = date;
  S.slot = null;
  updateProgress();
  markSelected(sec.day, '.chip', (input) => input.value === date);
  sec.form.hidden = true;
  loadSlots();
}

// ---------------------------------------------------------------- time

async function loadSlots() {
  const request = ++slotRequest;
  sec.time.hidden = false;
  mount(sec.time,
    h('h2', { id: 'h-time' }, 'Pick a time'),
    h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Finding free times' }));
  let data;
  try {
    data = await api(`/api/b/${encodeURIComponent(slug)}/slots?serviceId=${S.service.id}&date=${S.date}`);
  } catch (e) {
    if (request !== slotRequest) return;
    mount(sec.time,
      h('h2', { id: 'h-time' }, 'Pick a time'),
      h('p', { class: 'form-error', role: 'alert' }, errorText(e)),
      h('button', { class: 'btn secondary', onclick: () => loadSlots() }, 'Try again'));
    return;
  }
  if (request !== slotRequest) return; // user already picked another day

  if (!data.slots.length) {
    mount(sec.time,
      h('h2', { id: 'h-time' }, 'Pick a time'),
      h('p', { class: 'muted', role: 'status' }, `No free times on ${longDateFromStr(S.date)}. Try another day.`));
    return;
  }
  mount(sec.time,
    h('h2', { id: 'h-time' }, 'Pick a time'),
    h('div', { class: 'slots', role: 'radiogroup', 'aria-labelledby': 'h-time' },
      data.slots.map((slot) =>
        h('label', { class: 'slot' },
          h('input', { type: 'radio', name: 'slot', value: slot.startsAt, onchange: () => pickSlot(slot) }),
          slot.label))));
}

function pickSlot(slot) {
  S.slot = slot;
  updateProgress();
  markSelected(sec.time, '.slot', (input) => input.value === slot.startsAt);
  renderForm();
  sec.form.hidden = false;
  sec.form.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

// ---------------------------------------------------------------- form

function renderForm() {
  const name = h('input', {
    type: 'text', autocomplete: 'name', autocapitalize: 'words', value: draft.name,
    oninput: (e) => { draft.name = e.target.value; updateProgress(); },
    onblur: () => validateName(),
  });
  const phone = h('input', {
    type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '082 123 4567', value: draft.phone,
    oninput: (e) => { draft.phone = e.target.value; updateProgress(); },
    onblur: () => validatePhone(),
  });
  const consent = h('input', {
    type: 'checkbox', checked: draft.consent,
    onchange: (e) => { draft.consent = e.target.checked; if (draft.consent) setFieldError(consent, ''); updateProgress(); },
  });
  const consentErr = h('p', { class: 'field-error', id: 'consent-err' });
  consent.id = 'consent';
  consent.setAttribute('aria-describedby', 'consent-err');
  const formError = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, `Book ${S.slot.label}`);

  const validateName = () => {
    const ok = draft.name.trim().length > 0;
    setFieldError(name, ok ? '' : 'Enter your name.');
    return ok;
  };
  const validatePhone = () => {
    const ok = Boolean(normalisePhone(draft.phone));
    setFieldError(phone, ok ? '' : 'Enter a South African phone number, like 082 123 4567.');
    return ok;
  };

  const nameField = field('Your name', name);
  const phoneField = field('Phone number', phone, 'We use it to contact you about this booking.');

  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    formError.textContent = '';
    const okName = validateName();
    const okPhone = validatePhone();
    const okConsent = draft.consent;
    consentErr.textContent = okConsent ? '' : errorText({ code: 'consent_required' });
    if (!okName) return name.focus();
    if (!okPhone) return phone.focus();
    if (!okConsent) return consent.focus();

    submit.disabled = true;
    submit.textContent = 'Booking…';
    try {
      const res = await api(`/api/b/${encodeURIComponent(slug)}/bookings`, {
        method: 'POST',
        body: { serviceId: S.service.id, startsAt: S.slot.startsAt, name: draft.name.trim(), phone: draft.phone, consent: true },
      });
      showTicket(res.token);
    } catch (err) {
      submit.disabled = false;
      submit.textContent = `Book ${S.slot.label}`;
      formError.textContent = errorText(err);
      if (err.code === 'slot_taken' || err.code === 'outside_booking_window') {
        S.slot = null;
        updateProgress();
        sec.form.hidden = true;
        await loadSlots();
        toast(errorText(err), 'err');
      } else {
        formError.scrollIntoView({ block: 'nearest' });
      }
    }
  } },
    h('h2', { id: 'h-form' }, 'Your details'),
    h('div', { class: 'summary num' },
      h('span', null, S.service.name),
      h('span', null, `${longDateFromStr(S.date)}, ${S.slot.label}`),
      h('span', null, money(S.service.priceCents))),
    nameField,
    phoneField,
    h('label', { class: 'check', for: 'consent' }, consent,
      h('span', null, 'I agree to receive text messages about this booking.')),
    consentErr,
    formError,
    h('div', { class: 'submit-row' }, submit));
  mount(sec.form, form);
}

// -------------------------------------------------------------- ticket

function showTicket(token) {
  const manageUrl = `${location.origin}/manage/${token}`;
  document.title = 'Booked';
  mount(app,
    shopBar(S.shop),
    h('p', { class: 'ticket-ok' }, icon('check'), 'Booked'),
    h('h1', { class: 'sr-only' }, 'Your appointment'),
    h('article', { class: 'ticket', 'aria-label': 'Your appointment' },
      h('div', { class: 'ticket-top' },
        h('p', { class: 'ticket-shop' }, S.shop.name),
        h('p', { class: 'ticket-time' }, fmtTime(S.slot.startsAt)),
        h('p', { class: 'ticket-date' }, fmtLongDate(S.slot.startsAt))),
      h('div', { class: 'ticket-bottom' },
        h('dl', null,
          h('dt', null, 'Service'), h('dd', null, S.service.name),
          h('dt', null, 'Price'), h('dd', { class: 'num' }, money(S.service.priceCents)),
          h('dt', null, 'Name'), h('dd', null, draft.name.trim())))),
    h('div', { class: 'stack' },
      h('a', { class: 'btn primary block', href: `/manage/${token}` }, 'View or cancel this booking'),
      h('button', { class: 'btn secondary block', onclick: async () => {
        try {
          await navigator.clipboard.writeText(manageUrl);
          toast('Link copied');
        } catch {
          toast('Could not copy. Open the button above and copy the address.', 'err');
        }
      } }, icon('copy'), 'Copy link'),
      h('p', { class: 'muted' }, 'Save this link. It is how you view or cancel your booking.'),
      S.shop.phone ? h('p', { class: 'muted' }, 'Need to change the time? Call ', h('a', { href: `tel:${S.shop.phone}` }, prettyPhone(S.shop.phone)), '.') : null),
    h('p', { class: 'foot' }, `Booking by ${BRAND}`));
  const title = app.querySelector('.ticket-ok');
  title.setAttribute('tabindex', '-1');
  title.focus();
  scrollTo(0, 0);
}

// ------------------------------------------------------------- helpers

/** Toggle is-selected on the labels of a radio group without rebuilding it (keeps keyboard focus). */
function markSelected(container, labelSelector, isSelected) {
  for (const label of container.querySelectorAll(labelSelector)) {
    const input = label.querySelector('input');
    input.checked = isSelected(input);
    label.classList.toggle('is-selected', input.checked);
  }
}
