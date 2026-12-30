import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../sites/lantern-bike-works/server.js';

// A Monday at noon in Chicago; the first drop-off day is Tuesday 2026-12-01.
const NOW = () => new Date('2026-11-30T18:00:00Z');
const PASSWORD = 'test-owner-password';

async function start(options) {
  const server = createApp({ now: NOW, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

function basic(password) {
  return { authorization: `Basic ${Buffer.from(`owner:${password}`).toString('base64')}` };
}

// fetch() cleans up "../" in URLs, so send raw paths with http.request.
function rawGet(base, path) {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
}

const goodRequest = {
  name: 'Sam Rivera',
  phone: '312-555-0199',
  bike: 'Blue road bike',
  dropOffDate: '2026-12-01',
  selection: { tuneUp: null, repairs: { 'flat-fix': 2 }, rush: true },
  total: 1,
};

function post(base, body) {
  return fetch(`${base}/api/requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('with no owner password (demo mode)', () => {
  let app;
  before(async () => { app = await start({}); });
  after(() => app.server.close());

  test('the home page names the shop and says it is invented', async () => {
    const res = await fetch(`${app.base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /Lantern Bike Works/);
    assert.match(html, /invented/i);
  });

  test('the price list and the shared base CSS are served', async () => {
    const prices = await fetch(`${app.base}/shop.json`);
    assert.equal(prices.status, 200);
    assert.equal((await prices.json()).name, 'Lantern Bike Works');
    const css = await fetch(`${app.base}/base.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
  });

  test('paths outside the site folder are not served', async () => {
    assert.equal(await rawGet(app.base, '/..%2f..%2fpackage.json'), 404);
    assert.equal(await rawGet(app.base, '/../server.js'), 404);
    assert.equal(await rawGet(app.base, '/owner.html'), 404);
    assert.equal(await rawGet(app.base, '/%E0%A4%A'), 400);
  });

  test('a good request is stored with the total the server computed', async () => {
    const res = await post(app.base, goodRequest);
    assert.equal(res.status, 201);
    const saved = await res.json();
    assert.match(saved.id, /^LBW-\d+$/);
    assert.equal(saved.quote.total, 2 * 2000 + 3000);

    const list = await (await fetch(`${app.base}/api/requests`)).json();
    assert.equal(list.locked, false);
    assert.equal(list.requests[0].id, saved.id);
    assert.equal(list.requests[0].quote.total, 7000);
    assert.equal(list.requests[0].total, undefined);
  });

  test('the owner list starts with invented sample requests', async () => {
    const fresh = await start({});
    try {
      const list = await (await fetch(`${fresh.base}/api/requests`)).json();
      assert.ok(list.requests.length >= 2);
      assert.ok(list.requests.every((r) => r.sample === true));
    } finally {
      fresh.server.close();
    }
  });

  test('a bad request gets a message for each field', async () => {
    const res = await post(app.base, { ...goodRequest, name: '', selection: { repairs: { x: 1 } } });
    assert.equal(res.status, 400);
    const { fields } = await res.json();
    assert.ok(fields.name);
    assert.ok(fields.selection);
  });

  test('broken JSON and oversized bodies are refused', async () => {
    assert.equal((await post(app.base, '{not json')).status, 400);
    assert.equal((await post(app.base, { ...goodRequest, notes: 'x'.repeat(50_000) })).status, 413);
  });

  test('unknown API routes are 404', async () => {
    assert.equal((await fetch(`${app.base}/api/nope`)).status, 404);
    assert.equal((await fetch(`${app.base}/api/requests`, { method: 'DELETE' })).status, 404);
  });

  test('the owner page is open', async () => {
    const res = await fetch(`${app.base}/owner`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Drop-off requests/);
  });
});

describe('with OWNER_PASSWORD set', () => {
  let app;
  before(async () => { app = await start({ ownerPassword: PASSWORD }); });
  after(() => app.server.close());

  for (const path of ['/owner', '/api/requests']) {
    test(`${path} asks for the password`, async () => {
      const none = await fetch(`${app.base}${path}`);
      assert.equal(none.status, 401);
      assert.match(none.headers.get('www-authenticate'), /^Basic/);
      assert.equal((await fetch(`${app.base}${path}`, { headers: basic('wrong') })).status, 401);
      assert.equal((await fetch(`${app.base}${path}`, { headers: basic(PASSWORD) })).status, 200);
    });
  }

  test('the list says it is locked', async () => {
    const list = await (await fetch(`${app.base}/api/requests`, { headers: basic(PASSWORD) })).json();
    assert.equal(list.locked, true);
  });

  test('customers can still send requests without a password', async () => {
    assert.equal((await post(app.base, goodRequest)).status, 201);
  });
});

function suggest(base, body) {
  return fetch(`${base}/api/suggest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('repair suggestions', () => {
  describe('with no Claude client (no key)', () => {
    let app;
    before(async () => { app = await start({}); });
    after(() => app.server.close());

    test('suggests repairs from keywords', async () => {
      const res = await suggest(app.base, { text: 'My brakes squeal' });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.source, 'keywords');
      assert.deepEqual(data.selection, { tuneUp: null, repairs: { 'brake-adjustment': 1 }, rush: false });
      assert.equal(typeof data.reason, 'string');
    });

    test('refuses an empty description', async () => {
      const res = await suggest(app.base, { text: '   ' });
      assert.equal(res.status, 400);
      assert.ok((await res.json()).fields.describe);
    });

    test('refuses a body with no text', async () => {
      assert.equal((await suggest(app.base, {})).status, 400);
    });
  });

  describe('with a Claude client', () => {
    let app;
    const claude = {
      beta: {
        messages: {
          create: async () => ({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({ tuneUp: 'full-tune-up', repairs: [], reason: 'A full tune-up covers all of it.' }) }],
          }),
        },
      },
    };
    before(async () => { app = await start({ claude }); });
    after(() => app.server.close());

    test('returns Claude\'s suggestion', async () => {
      const data = await (await suggest(app.base, { text: 'Everything feels off' })).json();
      assert.equal(data.source, 'ai');
      assert.equal(data.selection.tuneUp, 'full-tune-up');
      assert.equal(data.reason, 'A full tune-up covers all of it.');
    });
  });
});
