import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanDescription,
  keywordSuggest,
  suggestRepairs,
  buildRequest,
  claudeClientFromEnv,
  SuggestError,
  MODEL,
  MAX_DESCRIPTION_CHARS,
} from '../sites/lantern-bike-works/suggest.js';

const shop = JSON.parse(
  readFileSync(new URL('../sites/lantern-bike-works/public/shop.json', import.meta.url), 'utf8'),
);

const quietLog = { warn() {} };

// A stand-in for the Anthropic client: it records the request and returns
// whatever reply (or error) the test gives it.
function fakeClient(reply) {
  const calls = [];
  return {
    calls,
    beta: {
      messages: {
        async create(params) {
          calls.push(params);
          if (reply instanceof Error) throw reply;
          return reply;
        },
      },
    },
  };
}

function claudeReply(data, stopReason = 'end_turn') {
  return {
    stop_reason: stopReason,
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }],
  };
}

describe('the description a customer types', () => {
  test('is trimmed', () => {
    assert.equal(cleanDescription('  brakes squeal  '), 'brakes squeal');
  });

  for (const [label, value] of [
    ['empty', ''],
    ['only spaces', '   '],
    ['not text', 42],
    ['missing', undefined],
  ]) {
    test(`is refused when ${label}`, () => {
      assert.throws(() => cleanDescription(value), SuggestError);
    });
  }

  test(`is refused when longer than ${MAX_DESCRIPTION_CHARS} characters`, () => {
    assert.throws(() => cleanDescription('a'.repeat(MAX_DESCRIPTION_CHARS + 1)), SuggestError);
    assert.doesNotThrow(() => cleanDescription('a'.repeat(MAX_DESCRIPTION_CHARS)));
  });
});

describe('keyword suggestions (no key)', () => {
  const cases = [
    ['My brakes squeal', null, { 'brake-adjustment': 1 }],
    ['Both tires keep going flat', null, { 'flat-fix': 2 }],
    ['Front tire has a puncture', null, { 'flat-fix': 1 }],
    ['The chain slips and the gears skip', null, { 'gear-adjustment': 1 }],
    ['The brake pads are worn down', null, { 'brake-pads': 1 }],
    ['My back wheel wobbles', null, { 'wheel-true': 1 }],
    ['The chain is rusty', null, { chain: 1 }],
    ['It needs a tune-up after the winter', 'basic-tune-up', {}],
  ];
  for (const [text, tuneUp, repairs] of cases) {
    test(`"${text}"`, () => {
      const { selection } = keywordSuggest(shop, text);
      assert.deepEqual(selection, { tuneUp, repairs, rush: false });
    });
  }

  test('a description with no known words suggests nothing and says so', () => {
    const result = keywordSuggest(shop, 'It makes a funny noise sometimes');
    assert.deepEqual(result.selection, { tuneUp: null, repairs: {}, rush: false });
    assert.match(result.reason, /couldn't match/);
    assert.match(result.reason, new RegExp(shop.phone));
  });

  test('"rubber" does not count as rubbing brakes', () => {
    assert.deepEqual(keywordSuggest(shop, 'The rubber grips are torn').selection.repairs, {});
  });

  test('the reason names what was matched', () => {
    assert.match(keywordSuggest(shop, 'brakes squeal').reason, /Brake adjustment/);
  });
});

describe('suggestRepairs with no client', () => {
  test('uses keywords', async () => {
    const result = await suggestRepairs(shop, 'brakes squeal');
    assert.equal(result.source, 'keywords');
    assert.deepEqual(result.selection.repairs, { 'brake-adjustment': 1 });
  });

  test('still refuses an empty description', async () => {
    await assert.rejects(suggestRepairs(shop, ''), SuggestError);
  });
});

describe('suggestRepairs with Claude', () => {
  test('returns what Claude picked', async () => {
    const client = fakeClient(
      claudeReply({
        tuneUp: 'none',
        repairs: [{ id: 'brake-adjustment', qty: 1 }, { id: 'gear-adjustment', qty: 1 }],
        reason: 'Squealing brakes and a slipping chain point to two adjustments.',
      }),
    );
    const result = await suggestRepairs(shop, 'brakes squeal and the chain slips', { client, log: quietLog });
    assert.equal(result.source, 'ai');
    assert.deepEqual(result.selection, {
      tuneUp: null,
      repairs: { 'brake-adjustment': 1, 'gear-adjustment': 1 },
      rush: false,
    });
    assert.equal(result.reason, 'Squealing brakes and a slipping chain point to two adjustments.');
  });

  test('keeps only repairs on the price list, within their limits', async () => {
    const client = fakeClient(
      claudeReply({
        tuneUp: 'basic-tune-up',
        repairs: [
          { id: 'flat-fix', qty: 2 },
          { id: 'chain', qty: 2 }, // a chain can only be fitted once
          { id: 'brake-adjustment', qty: 1 }, // already in the basic tune-up
          { id: 'frame-respray', qty: 1 }, // not on the price list
        ],
        reason: `  ${'Long reason. '.repeat(50)}`,
      }),
    );
    const result = await suggestRepairs(shop, 'it needs everything', { client, log: quietLog });
    assert.deepEqual(result.selection, {
      tuneUp: 'basic-tune-up',
      repairs: { 'flat-fix': 2, chain: 1 },
      rush: false,
    });
    assert.ok(result.reason.length <= 300);
    assert.match(result.reason, /^Long reason/);
  });

  test('an unknown tune-up becomes no tune-up', async () => {
    const client = fakeClient(claudeReply({ tuneUp: 'mega-tune-up', repairs: [], reason: 'x' }));
    const result = await suggestRepairs(shop, 'tune it up', { client, log: quietLog });
    assert.equal(result.selection.tuneUp, null);
  });

  for (const stopReason of ['refusal', 'schema_enforcement_failed', 'max_tokens']) {
    test(`falls back to keywords when Claude stops with ${stopReason}`, async () => {
      const warnings = [];
      const client = fakeClient(claudeReply({ tuneUp: 'overhaul', repairs: [], reason: 'x' }, stopReason));
      const result = await suggestRepairs(shop, 'brakes squeal', { client, log: { warn: (m) => warnings.push(m) } });
      assert.equal(result.source, 'keywords');
      assert.deepEqual(result.selection.repairs, { 'brake-adjustment': 1 });
      assert.match(warnings[0], new RegExp(stopReason));
    });
  }

  test('falls back to keywords when the reply is not JSON', async () => {
    const client = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sure! Brakes.' }] });
    const result = await suggestRepairs(shop, 'brakes squeal', { client, log: quietLog });
    assert.equal(result.source, 'keywords');
  });

  test('falls back to keywords when the API call fails', async () => {
    const warnings = [];
    const client = fakeClient(Object.assign(new Error('Overloaded'), { status: 529 }));
    const result = await suggestRepairs(shop, 'brakes squeal', { client, log: { warn: (m) => warnings.push(m) } });
    assert.equal(result.source, 'keywords');
    assert.match(warnings[0], /529/);
  });
});

describe('the request sent to Claude', () => {
  const request = buildRequest(shop, 'brakes squeal');

  test('uses the default model with refusal fallbacks on', () => {
    assert.equal(request.model, MODEL);
    assert.equal(MODEL, 'claude-opus-5-6');
    assert.equal(request.fallbacks, 'default');
    assert.deepEqual(request.betas, ['server-side-fallback-2026-07-01']);
  });

  test('asks for low effort, since this is a short classification', () => {
    assert.equal(request.output_config.effort, 'low');
  });

  test('puts the customer text in the user message, marked as their words', () => {
    assert.equal(request.messages.length, 1);
    assert.equal(request.messages[0].role, 'user');
    assert.match(request.messages[0].content, /<customer_description>\nbrakes squeal\n<\/customer_description>/);
    assert.doesNotMatch(request.system, /brakes squeal/);
  });

  test('limits the answer to the shop price list', () => {
    const { schema } = request.output_config.format;
    assert.equal(request.output_config.format.type, 'json_schema');
    assert.deepEqual(schema.properties.tuneUp.enum, ['none', ...shop.tuneUps.map((t) => t.id)]);
    assert.deepEqual(schema.properties.repairs.items.properties.id.enum, shop.repairs.map((r) => r.id));
    assert.equal(schema.additionalProperties, false);
    assert.equal(schema.properties.repairs.items.additionalProperties, false);
  });

  test('lists every repair in the system prompt', () => {
    for (const item of [...shop.tuneUps, ...shop.repairs]) assert.match(request.system, new RegExp(item.id));
  });
});

describe('claudeClientFromEnv', () => {
  test('returns no client when ANTHROPIC_API_KEY is not set', async () => {
    assert.equal(await claudeClientFromEnv({}), null);
  });
});
