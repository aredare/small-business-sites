// Checks a drop-off request from the page and keeps requests in memory.
import { quote, dropOffDays, QuoteError } from './public/quote.js';

const LIMITS = { name: 80, phone: 30, email: 120, bike: 120, notes: 500 };
const MIN_PHONE_DIGITS = 7;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_PREFIX = 'LBW-';
const FIRST_ID = 1001;

export class RequestError extends Error {
  constructor(fields) {
    super('Please fix the highlighted fields.');
    this.fields = fields;
  }
}

function text(value, field, fields, { required }) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') {
    fields[field] = 'Must be text.';
    return '';
  }
  const trimmed = value.trim();
  if (required && trimmed === '') fields[field] = 'Required.';
  else if (trimmed.length > LIMITS[field]) fields[field] = `Keep it under ${LIMITS[field]} characters.`;
  return trimmed;
}

// Returns { name, phone, email, bike, notes, dropOffDate, quote }.
// Throws RequestError with a message for each bad field. Any total or price
// the page sent is ignored: the quote is always computed here.
export function validateRequest(shop, body, todayIso) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RequestError({ form: 'Send the request as a JSON object.' });
  }
  const fields = {};
  const name = text(body.name, 'name', fields, { required: true });
  const phone = text(body.phone, 'phone', fields, { required: false });
  const email = text(body.email, 'email', fields, { required: false });
  const bike = text(body.bike, 'bike', fields, { required: true });
  const notes = text(body.notes, 'notes', fields, { required: false });

  if (!phone && !email) fields.contact = 'Give a phone number or an email.';
  if (phone && phone.replace(/\D/g, '').length < MIN_PHONE_DIGITS) {
    fields.phone = 'Enter a full phone number.';
  }
  if (email && !EMAIL_PATTERN.test(email)) fields.email = 'Enter a valid email.';

  const dropOffDate = body.dropOffDate;
  if (!dropOffDays(shop, todayIso).includes(dropOffDate)) {
    fields.dropOffDate = 'Pick one of the listed drop-off days.';
  }

  let result;
  try {
    result = quote(shop, body.selection);
  } catch (err) {
    if (!(err instanceof QuoteError)) throw err;
    fields.selection = err.message;
  }

  if (Object.keys(fields).length > 0) throw new RequestError(fields);
  return { name, phone, email, bike, notes, dropOffDate, quote: result };
}

// Keeps the newest `limit` requests, numbered LBW-1001, LBW-1002, ...
export function createRequestStore(limit) {
  const requests = [];
  let nextNumber = FIRST_ID;
  return {
    add(request) {
      const stored = { id: `${ID_PREFIX}${nextNumber++}`, ...request };
      requests.unshift(stored);
      if (requests.length > limit) requests.length = limit;
      return stored;
    },
    list() {
      return [...requests];
    },
  };
}
