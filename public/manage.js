import {
  api, h, mount, icon, toast, errorText, focusHeading, applyStyle, shopBar,
  BRAND, money, fmtTime, fmtLongDate, prettyPhone, statusChip,
} from './common.js';

const token = decodeURIComponent(location.pathname.split('/')[2] ?? '');
const app = document.getElementById('app');

load();

async function load() {
  let b;
  try {
    b = await api(`/api/bookings/${encodeURIComponent(token)}`);
  } catch (e) {
    mount(app,
      h('h1', null, e.status === 404 ? 'Booking not found' : 'Could not load this booking'),
      h('p', { class: 'muted' }, e.status === 404 ? 'Check the link you were sent. It may be incomplete.' : errorText(e)),
      e.status === 404 ? null : h('p', { class: 'submit-row' }, h('button', { class: 'btn secondary', onclick: load }, 'Try again')));
    return focusHeading(app);
  }
  render(b);
}

function render(b) {
  document.title = `Your booking at ${b.business}`;
  applyStyle(b.style);
  const closed = b.status !== 'confirmed';

  const actions = h('div', { class: 'stack' });
  if (b.canCancel) {
    actions.append(cancelControl());
  } else if (b.status === 'confirmed') {
    actions.append(
      h('p', null, 'It is too close to your appointment to cancel online.'),
      b.businessPhone
        ? h('a', { class: 'btn primary block', href: `tel:${b.businessPhone}` }, icon('phone'), `Call ${prettyPhone(b.businessPhone)}`)
        : h('p', { class: 'muted' }, 'Please contact the shop directly.'));
  }

  mount(app,
    shopBar({ name: b.business, slug: b.slug, images: b.images }),
    h('h1', { class: 'sr-only' }, `Your booking at ${b.business}`),
    h('p', { class: 'row' }, statusChip(b.status)),
    h('article', { class: `ticket${closed ? ' muted-ticket' : ''}`, 'aria-label': 'Your appointment' },
      h('div', { class: 'ticket-top' },
        h('p', { class: 'ticket-shop' }, b.business),
        h('p', { class: 'ticket-time' }, fmtTime(b.startsAt)),
        h('p', { class: 'ticket-date' }, fmtLongDate(b.startsAt))),
      h('div', { class: 'ticket-bottom' },
        h('dl', null,
          h('dt', null, 'Service'), h('dd', null, b.service),
          h('dt', null, 'Price'), h('dd', { class: 'num' }, money(b.priceCents))))),
    actions,
    h('p', { class: 'foot' }, `Booking by ${BRAND}`));
  focusHeading(app);
}

/** Cancel asks once, inline. No modal: nothing here needs to trap focus. */
function cancelControl() {
  const box = h('div');
  const ask = () => {
    const yes = h('button', { class: 'btn solid-danger', onclick: () => doCancel(yes) }, 'Yes, cancel');
    const keep = h('button', { class: 'btn secondary', onclick: reset }, 'Keep booking');
    mount(box,
      h('p', { class: 'confirm-text', role: 'alert' }, 'Cancel this booking?'),
      h('div', { class: 'row wrap' }, yes, keep));
    keep.focus();
  };
  const reset = () => {
    const start = h('button', { class: 'btn danger block', onclick: ask }, icon('x'), 'Cancel booking');
    mount(box, start);
    start.focus();
  };
  mount(box, h('button', { class: 'btn danger block', onclick: ask }, icon('x'), 'Cancel booking'));
  return box;
}

async function doCancel(button) {
  button.disabled = true;
  button.textContent = 'Cancelling…';
  try {
    await api(`/api/bookings/${encodeURIComponent(token)}/cancel`, { method: 'POST' });
    toast('Booking cancelled');
    await load();
  } catch (e) {
    button.disabled = false;
    button.textContent = 'Yes, cancel';
    toast(errorText(e), 'err');
    if (e.code === 'past_cancel_cutoff') await load();
  }
}
