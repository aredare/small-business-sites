// The customer page: builds the choices from shop.json, shows a live
// estimate with the same quote() the server uses, and sends the request.
import { quote, dropOffDays, todayIn, formatPrice, formatDay, QuoteError } from './quote.js';

const shop = await (await fetch('/shop.json')).json();
const form = document.querySelector('#quote-form');
const FIELDS = ['name', 'phone', 'email', 'bike', 'dropOffDate', 'notes'];
const ERROR_SLOTS = [...FIELDS, 'contact', 'selection', 'form'];

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function plural(unit, qty) {
  return `${qty} ${unit}${qty === 1 ? '' : 's'}`;
}

function choice({ type, name, value, title, price, detail, checked = false, extra }) {
  const input = el('input', { type, name, value, checked });
  return el(
    'label',
    { className: 'choice' },
    input,
    el('span', { className: 'name' }, title),
    el('span', { className: 'price' }, price),
    ...(detail ? [el('span', { className: 'detail' }, detail)] : []),
    ...(extra ? [el('span', { className: 'extra' }, extra)] : []),
  );
}

function renderChoices() {
  document.querySelector('#tagline').textContent = shop.tagline;
  document.querySelector('#contact-line').textContent = `${shop.hours} Call ${shop.phone} or email ${shop.email}.`;

  document.querySelector('#tune-ups').append(
    choice({ type: 'radio', name: 'tuneUp', value: '', title: 'No tune-up', price: '', checked: true }),
    ...shop.tuneUps.map((t) =>
      choice({ type: 'radio', name: 'tuneUp', value: t.id, title: t.name, price: formatPrice(t.price), detail: t.description }),
    ),
  );

  document.querySelector('#repairs').append(
    ...shop.repairs.map((r) => {
      const included = el('span', { className: 'badge', hidden: true, id: `included-${r.id}` }, 'Included in your tune-up');
      let qty = null;
      if (r.maxQty > 1) {
        const options = Array.from({ length: r.maxQty }, (_, i) =>
          el('option', { value: String(i + 1) }, plural(r.unit, i + 1)),
        );
        qty = el('select', { name: `qty-${r.id}`, hidden: true, ariaLabel: `How many for ${r.name}` }, ...options);
      }
      const price = r.unit ? `${formatPrice(r.price)} / ${r.unit}` : formatPrice(r.price);
      const extra = el('span', {}, included, ...(qty ? [qty] : []));
      return choice({ type: 'checkbox', name: `repair-${r.id}`, value: r.id, title: r.name, price, detail: r.description, extra });
    }),
  );

  document.querySelector('#rush').append(
    choice({
      type: 'checkbox',
      name: 'rush',
      value: 'rush',
      title: shop.rush.name,
      price: `+${formatPrice(shop.rush.price)}`,
      detail: shop.rush.description,
    }),
  );

  const today = todayIn(shop.timeZone);
  document.querySelector('#drop-off-date').append(
    ...dropOffDays(shop, today).map((day) =>
      el('option', { value: day }, day === today ? `Today, ${formatDay(day)}` : formatDay(day)),
    ),
  );
}

function currentSelection() {
  const repairs = {};
  for (const r of shop.repairs) {
    if (!form.elements[`repair-${r.id}`].checked) continue;
    const qty = form.elements[`qty-${r.id}`];
    repairs[r.id] = qty ? Number(qty.value) : 1;
  }
  return {
    tuneUp: form.elements.tuneUp.value || null,
    repairs,
    rush: form.elements.rush.checked,
  };
}

function readyText(days) {
  return days === 1 ? 'Ready the day after drop-off' : `Ready about ${days} days after drop-off`;
}

function update() {
  const selection = currentSelection();
  const tier = shop.tuneUps.find((t) => t.id === selection.tuneUp);
  for (const r of shop.repairs) {
    const picked = r.id in selection.repairs;
    document.querySelector(`#included-${r.id}`).hidden = !(picked && tier?.includes.includes(r.id));
    const qty = form.elements[`qty-${r.id}`];
    if (qty) qty.hidden = !picked;
  }

  let result = null;
  try {
    result = quote(shop, selection);
  } catch (err) {
    if (!(err instanceof QuoteError)) throw err;
  }

  const body = document.querySelector('#summary-body');
  const bar = document.querySelector('#bar-estimate');
  document.querySelector('#error-selection').textContent = '';
  if (!result) {
    body.replaceChildren(el('p', {}, 'Pick a tune-up or a repair to see your price.'));
    bar.replaceChildren(el('strong', {}, '$0'), el('span', {}, 'Pick a repair to see a price'));
    return;
  }
  const rows = result.lines.map((line) => {
    const label = line.qty > 1 ? `${line.name} × ${line.qty}` : line.name;
    return el('tr', {}, el('td', {}, label), el('td', {}, line.included ? 'Included' : formatPrice(line.amount)));
  });
  rows.push(el('tr', { className: 'total' }, el('td', {}, 'Estimate'), el('td', {}, formatPrice(result.total))));
  body.replaceChildren(el('table', {}, el('tbody', {}, ...rows)), el('p', { className: 'fine' }, readyText(result.readyInDays)));
  bar.replaceChildren(el('strong', {}, formatPrice(result.total)), el('span', {}, readyText(result.readyInDays)));
}

function showErrors(fields) {
  let first = null;
  for (const [field, message] of Object.entries(fields)) {
    const slot = document.querySelector(`#error-${field}`) ?? document.querySelector('#error-form');
    slot.textContent = message;
    const input = form.elements[field];
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      first ??= input;
    }
  }
  (first ?? document.querySelector('#summary')).scrollIntoView({ behavior: 'smooth', block: 'center' });
  first?.focus({ preventScroll: true });
}

function clearErrors() {
  for (const slot of ERROR_SLOTS) document.querySelector(`#error-${slot}`).textContent = '';
  for (const field of FIELDS) form.elements[field].removeAttribute('aria-invalid');
}

async function send(event) {
  event.preventDefault();
  clearErrors();
  const button = document.querySelector('#send');
  button.disabled = true;
  button.textContent = 'Sending…';
  const payload = { selection: currentSelection() };
  for (const field of FIELDS) payload[field] = form.elements[field].value;
  try {
    const res = await fetch('/api/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.status === 201) showConfirmation(data);
    else showErrors(data.fields ?? { form: data.error });
  } catch {
    showErrors({ form: 'Could not reach the shop. Check your connection and try again.' });
  } finally {
    button.disabled = false;
    button.textContent = 'Send drop-off request';
  }
}

function showConfirmation(saved) {
  document.querySelector('#confirmation-text').textContent =
    `Request ${saved.id}: drop off your ${saved.bike} on ${formatDay(saved.dropOffDate)}. ` +
    `Your estimate is ${formatPrice(saved.quote.total)}. ${readyText(saved.quote.readyInDays)}.`;
  form.hidden = true;
  document.querySelector('#bottom-bar').hidden = true;
  const card = document.querySelector('#confirmation');
  card.hidden = false;
  card.focus();
}

// Ticks the suggested items in the price list, so the estimate updates and
// the customer can still change anything.
function applySelection(selection) {
  form.elements.tuneUp.value = selection.tuneUp ?? '';
  for (const r of shop.repairs) {
    const qty = selection.repairs[r.id];
    form.elements[`repair-${r.id}`].checked = Boolean(qty);
    const select = form.elements[`qty-${r.id}`];
    if (select && qty) select.value = String(qty);
  }
  update();
}

const SOURCE_NOTES = {
  ai: 'Suggested by AI from your description. Check the list below and change anything you like.',
  keywords: 'Matched from keywords, because AI suggestions are off on this copy of the site. Check the list below and change anything you like.',
};

async function suggest(event) {
  event.preventDefault();
  const describeForm = event.currentTarget;
  const error = document.querySelector('#error-describe');
  const button = document.querySelector('#suggest');
  error.textContent = '';
  document.querySelector('#suggestion').hidden = true;
  button.disabled = true;
  button.textContent = 'Thinking…';
  try {
    const res = await fetch('/api/suggest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: describeForm.elements.description.value }),
    });
    const data = await res.json();
    if (res.status !== 200) {
      error.textContent = data.fields?.describe ?? data.error;
      return;
    }
    const picked = data.selection.tuneUp || Object.keys(data.selection.repairs).length;
    if (picked) applySelection(data.selection);
    document.querySelector('#suggestion-reason').textContent = data.reason;
    document.querySelector('#suggestion-note').textContent = picked ? SOURCE_NOTES[data.source] : '';
    document.querySelector('#suggestion').hidden = false;
  } catch {
    error.textContent = 'Could not reach the shop. Check your connection and try again.';
  } finally {
    button.disabled = false;
    button.textContent = 'Suggest repairs';
  }
}

function startOver() {
  form.reset();
  clearErrors();
  update();
  form.hidden = false;
  document.querySelector('#bottom-bar').hidden = false;
  document.querySelector('#confirmation').hidden = true;
  window.scrollTo({ top: 0 });
}

renderChoices();
update();
form.addEventListener('change', update);
form.addEventListener('submit', send);
document.querySelector('#describe-form').addEventListener('submit', suggest);
document.querySelector('#start-over').addEventListener('click', startOver);
