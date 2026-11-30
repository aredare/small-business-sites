// Price math for a repair quote. The page imports this file to show a live
// total, and the server imports the same file to recompute the total it
// stores, so the two can never disagree. All amounts are in cents.

export const DROP_OFF_WINDOW_DAYS = 14;

export class QuoteError extends Error {}

// selection: { tuneUp: id | null, repairs: { [id]: quantity }, rush: boolean }
// Returns { lines: [{ id, name, qty, amount, included }], total, readyInDays }.
export function quote(shop, selection) {
  if (!selection || typeof selection !== 'object') {
    throw new QuoteError('Pick at least one repair.');
  }
  const { tuneUp = null, repairs = {}, rush = false } = selection;
  if (typeof rush !== 'boolean') throw new QuoteError('Rush must be true or false.');
  if (typeof repairs !== 'object' || repairs === null || Array.isArray(repairs)) {
    throw new QuoteError('Repairs must be a list of quantities.');
  }

  const lines = [];
  let included = [];
  if (tuneUp !== null) {
    const tier = shop.tuneUps.find((t) => t.id === tuneUp);
    if (!tier) throw new QuoteError(`Unknown tune-up: ${tuneUp}`);
    lines.push({ id: tier.id, name: tier.name, qty: 1, amount: tier.price, included: false });
    included = tier.includes;
  }

  for (const [id, qty] of Object.entries(repairs)) {
    const repair = shop.repairs.find((r) => r.id === id);
    if (!repair) throw new QuoteError(`Unknown repair: ${id}`);
    if (!Number.isInteger(qty) || qty < 0 || qty > repair.maxQty) {
      throw new QuoteError(`${repair.name}: pick between 0 and ${repair.maxQty}.`);
    }
    if (qty === 0) continue;
    const isIncluded = included.includes(id);
    lines.push({
      id,
      name: repair.name,
      qty,
      amount: isIncluded ? 0 : repair.price * qty,
      included: isIncluded,
    });
  }

  if (lines.length === 0) throw new QuoteError('Pick at least one repair.');

  if (rush) {
    lines.push({ id: shop.rush.id, name: shop.rush.name, qty: 1, amount: shop.rush.price, included: false });
  }

  return {
    lines,
    total: lines.reduce((sum, line) => sum + line.amount, 0),
    readyInDays: rush ? shop.turnaroundDays.rush : shop.turnaroundDays.standard,
  };
}

// The dates (YYYY-MM-DD) a customer can drop off: open days from today
// through the next DROP_OFF_WINDOW_DAYS - 1 days.
export function dropOffDays(shop, todayIso) {
  const days = [];
  const date = new Date(`${todayIso}T00:00:00Z`);
  for (let i = 0; i < DROP_OFF_WINDOW_DAYS; i++) {
    if (shop.openWeekdays.includes(date.getUTCDay())) {
      days.push(date.toISOString().slice(0, 10));
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
}

// Today's date (YYYY-MM-DD) in the shop's time zone.
export function todayIn(timeZone, now = new Date()) {
  // The en-CA locale formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}

// "2026-12-01" -> "Tue, Dec 1". The date has no time zone, so format it as UTC.
export function formatDay(isoDate) {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

export function formatPrice(cents) {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}
