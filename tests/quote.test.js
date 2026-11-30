import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  quote,
  dropOffDays,
  todayIn,
  formatPrice,
  formatDay,
  QuoteError,
} from '../sites/lantern-bike-works/public/quote.js';

const shop = JSON.parse(
  readFileSync(new URL('../sites/lantern-bike-works/public/shop.json', import.meta.url)),
);

test('a basic tune-up alone costs $75 and is ready in 3 days', () => {
  const result = quote(shop, { tuneUp: 'basic-tune-up', repairs: {}, rush: false });
  assert.equal(result.total, 7500);
  assert.equal(result.readyInDays, 3);
  assert.deepEqual(result.lines.map((l) => l.id), ['basic-tune-up']);
});

test('a repair that the tune-up includes is listed at $0 as included', () => {
  const result = quote(shop, {
    tuneUp: 'basic-tune-up',
    repairs: { 'brake-adjustment': 1, chain: 1 },
    rush: false,
  });
  const brake = result.lines.find((l) => l.id === 'brake-adjustment');
  assert.equal(brake.included, true);
  assert.equal(brake.amount, 0);
  assert.equal(result.total, 7500 + 4500);
});

test('a flat fix on both wheels costs twice the single price', () => {
  const result = quote(shop, { tuneUp: null, repairs: { 'flat-fix': 2 }, rush: false });
  assert.equal(result.total, 4000);
  assert.equal(result.lines[0].qty, 2);
});

test('rush adds $30 and makes the bike ready in 1 day', () => {
  const result = quote(shop, { tuneUp: null, repairs: { 'flat-fix': 1 }, rush: true });
  assert.equal(result.total, 2000 + 3000);
  assert.equal(result.readyInDays, 1);
  assert.equal(result.lines.at(-1).id, 'rush');
});

test('a repair with quantity 0 is left out', () => {
  const result = quote(shop, { tuneUp: null, repairs: { chain: 1, 'flat-fix': 0 }, rush: false });
  assert.deepEqual(result.lines.map((l) => l.id), ['chain']);
});

test('invalid selections throw QuoteError', () => {
  const bad = [
    { tuneUp: 'gold-plated-tune-up', repairs: {}, rush: false },
    { tuneUp: null, repairs: { 'paint-job': 1 }, rush: false },
    { tuneUp: null, repairs: { 'flat-fix': 3 }, rush: false },
    { tuneUp: null, repairs: { 'flat-fix': 1.5 }, rush: false },
    { tuneUp: null, repairs: { chain: 2 }, rush: false },
    { tuneUp: null, repairs: {}, rush: false },
    { tuneUp: null, repairs: {}, rush: true },
    { tuneUp: null, repairs: { chain: 1 }, rush: 'yes' },
    { tuneUp: null, repairs: ['chain'], rush: false },
    null,
  ];
  for (const selection of bad) {
    assert.throws(() => quote(shop, selection), QuoteError, JSON.stringify(selection));
  }
});

test('drop-off days skip Mondays and cover the next 14 days', () => {
  // 2026-11-30 is a Monday, when the shop is closed.
  const days = dropOffDays(shop, '2026-11-30');
  assert.equal(days.length, 12);
  assert.equal(days[0], '2026-12-01');
  assert.equal(days.at(-1), '2026-12-13');
  assert.ok(!days.includes('2026-12-07'));
});

test('drop-off days include today when the shop is open', () => {
  assert.equal(dropOffDays(shop, '2026-12-01')[0], '2026-12-01');
});

test("today's date is Chicago's date, not UTC's", () => {
  // 03:00 UTC on Dec 1 is 9:00 PM on Nov 30 in Chicago.
  assert.equal(todayIn('America/Chicago', new Date('2026-12-01T03:00:00Z')), '2026-11-30');
});

test('drop-off days format as a short weekday and date', () => {
  assert.equal(formatDay('2026-12-01'), 'Tue, Dec 1');
});

test('prices format as dollars, with cents only when needed', () => {
  assert.equal(formatPrice(7500), '$75');
  assert.equal(formatPrice(7550), '$75.50');
  assert.equal(formatPrice(0), '$0');
});
