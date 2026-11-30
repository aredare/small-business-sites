import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validateRequest,
  createRequestStore,
  RequestError,
} from '../sites/lantern-bike-works/requests.js';

const shop = JSON.parse(
  readFileSync(new URL('../sites/lantern-bike-works/public/shop.json', import.meta.url)),
);
const TODAY = '2026-11-30'; // a Monday; the first drop-off day is 2026-12-01

function body(overrides = {}) {
  return {
    name: 'Sam Rivera',
    phone: '(312) 555-0199',
    email: '',
    bike: 'Blue road bike',
    notes: 'Back brake squeals',
    dropOffDate: '2026-12-01',
    selection: { tuneUp: 'basic-tune-up', repairs: { 'flat-fix': 1 }, rush: false },
    ...overrides,
  };
}

function fieldErrors(input) {
  try {
    validateRequest(shop, input, TODAY);
  } catch (err) {
    assert.ok(err instanceof RequestError);
    return err.fields;
  }
  assert.fail('expected a RequestError');
}

test('a valid request comes back trimmed, with the quote the server computed', () => {
  const clean = validateRequest(shop, body({ name: '  Sam Rivera  ', total: 1 }), TODAY);
  assert.equal(clean.name, 'Sam Rivera');
  assert.equal(clean.dropOffDate, '2026-12-01');
  assert.equal(clean.quote.total, 7500 + 2000);
  assert.equal(clean.total, undefined);
});

test('email alone is enough contact', () => {
  const clean = validateRequest(shop, body({ phone: '', email: 'sam@example.com' }), TODAY);
  assert.equal(clean.email, 'sam@example.com');
  assert.equal(clean.phone, '');
});

test('each bad field gets its own message', () => {
  assert.ok(fieldErrors(body({ name: '   ' })).name);
  assert.ok(fieldErrors(body({ name: 'x'.repeat(81) })).name);
  assert.ok(fieldErrors(body({ bike: '' })).bike);
  assert.ok(fieldErrors(body({ phone: '', email: '' })).contact);
  assert.ok(fieldErrors(body({ email: 'not-an-email' })).email);
  assert.ok(fieldErrors(body({ phone: '12' })).phone);
  assert.ok(fieldErrors(body({ notes: 'x'.repeat(501) })).notes);
  assert.ok(fieldErrors(body({ dropOffDate: '2026-12-07' })).dropOffDate); // a Monday
  assert.ok(fieldErrors(body({ dropOffDate: '2027-01-15' })).dropOffDate); // too far ahead
  assert.ok(fieldErrors(body({ selection: { repairs: { 'paint-job': 1 } } })).selection);
  assert.ok(fieldErrors(body({ name: 42 })).name);
});

test('a request that is not an object is rejected', () => {
  assert.throws(() => validateRequest(shop, null, TODAY), RequestError);
  assert.throws(() => validateRequest(shop, [], TODAY), RequestError);
});

test('the store lists newest first and keeps only the newest requests', () => {
  const store = createRequestStore(2);
  store.add({ name: 'A' });
  store.add({ name: 'B' });
  store.add({ name: 'C' });
  assert.deepEqual(store.list().map((r) => r.name), ['C', 'B']);
});

test('the store numbers requests in order', () => {
  const store = createRequestStore(10);
  const first = store.add({ name: 'A' });
  const second = store.add({ name: 'B' });
  assert.equal(first.id, 'LBW-1001');
  assert.equal(second.id, 'LBW-1002');
});
