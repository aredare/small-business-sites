// The owner page: lists drop-off requests, newest first. Every value from a
// customer is set with textContent, so it can never run as HTML.
import { formatPrice, formatDay } from './quote.js';

const shop = await (await fetch('/shop.json')).json();
const received = new Intl.DateTimeFormat('en-US', {
  timeZone: shop.timeZone,
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function contactLinks(request) {
  const links = [];
  if (request.phone) links.push(el('a', { href: `tel:${request.phone.replace(/[^\d+]/g, '')}` }, request.phone));
  if (request.email) links.push(el('a', { href: `mailto:${encodeURIComponent(request.email)}` }, request.email));
  return links.flatMap((link, i) => (i === 0 ? [link] : [' · ', link]));
}

function card(request) {
  const head = el(
    'div',
    { className: 'request-head' },
    el('span', {}, `${request.id} · ${received.format(new Date(request.receivedAt))}`),
    ...(request.sample ? [el('span', { className: 'badge sample' }, 'Sample')] : []),
  );
  const lines = request.quote.lines.map((line) => {
    const label = line.qty > 1 ? `${line.name} × ${line.qty}` : line.name;
    return el('li', {}, `${label}: ${line.included ? 'included' : formatPrice(line.amount)}`);
  });
  return el(
    'li',
    { className: 'card' },
    head,
    el('p', { className: 'request-who' }, request.name),
    el('p', { className: 'request-meta' }, ...contactLinks(request)),
    el('p', { className: 'request-meta' }, `${request.bike} · drop-off ${formatDay(request.dropOffDate)}`),
    el('ul', { className: 'request-lines' }, ...lines),
    el('p', { className: 'request-total' }, `Estimate ${formatPrice(request.quote.total)}`),
    ...(request.notes ? [el('p', { className: 'request-notes' }, `“${request.notes}”`)] : []),
  );
}

async function load() {
  const res = await fetch('/api/requests');
  if (!res.ok) {
    document.querySelector('#count').textContent = 'Could not load requests. Reload the page to try again.';
    return;
  }
  const { locked, requests } = await res.json();
  document.querySelector('#open-notice').hidden = locked;
  document.querySelector('#count').textContent =
    requests.length === 1 ? '1 request' : `${requests.length} requests`;
  document.querySelector('#requests').replaceChildren(...requests.map(card));
}

document.querySelector('#refresh').addEventListener('click', load);
await load();
