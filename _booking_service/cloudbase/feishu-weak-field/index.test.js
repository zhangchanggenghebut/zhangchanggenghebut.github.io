'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {randomUUID} = require('node:crypto');
const {createHandler} = require('./index');

const origin = 'https://zhangchanggenghebut.github.io';
const now = () => Date.parse('2026-12-10T00:00:00Z');
const env = {FEISHU_APP_ID: 'test-app', FEISHU_APP_SECRET: 'test-secret', FEISHU_APP_TOKEN: 'test-base', FEISHU_TABLE_ID: 'test-table'};
function newBooking() {
  return {
    device: 'weak-field', start_at: '2026-12-11T09:00:00+08:00', end_at: '2026-12-11T10:00:00+08:00',
    name: '测试学生（测试导师）', phone: '00000000000', request_id: randomUUID(),
  };
}

async function serve(t, fetchImpl, settings = env) {
  const server = http.createServer(createHandler({fetchImpl, now, env: settings}));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return async (body, overrides = {}) => {
    const url = 'http://127.0.0.1:' + server.address().port + '/weak-field-bookings';
    const response = await fetch(url, {
      method: 'POST', headers: {origin, 'Content-Type': 'application/json'}, body: JSON.stringify(body), ...overrides,
    });
    return {status: response.status, headers: response.headers, text: await response.text()};
  };
}

function feishuStub(create, counts = {}) {
  return async (url, options) => {
    if (String(url) === 'https://accounts.feishu.cn/oauth/v3/token') {
      assert.equal(options.body.get('grant_type'), 'client_credentials');
      assert.equal(options.body.get('client_secret'), env.FEISHU_APP_SECRET);
      counts.tokens = (counts.tokens || 0) + 1;
      return Response.json({access_token: 'test-token', token_type: 'Bearer', expires_in: 7200});
    }
    assert.equal(url.origin, 'https://open.feishu.cn');
    assert.equal(url.pathname, '/open-apis/bitable/v1/apps/test-base/tables/test-table/records');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    counts.creates = (counts.creates || 0) + 1;
    return create(url.searchParams.get('client_token'), JSON.parse(options.body).fields);
  };
}

test('real HTTP handler confirms a Feishu record and keeps private fields out of its response', async t => {
  const input = newBooking();
  const request = await serve(t, feishuStub((id, fields) => {
    assert.equal(id, input.request_id);
    assert.deepEqual(fields, {Text: input.name + ' 09:00–10:00', Date: Date.parse(input.start_at),
      'Date 2': Date.parse(input.end_at), 'Phone Number': input.phone});
    return Response.json({code: 0, data: {record: {record_id: 'recTest', fields}}});
  }));
  const reply = await request(input);
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(JSON.parse(reply.text), {record_id: 'recTest'});
});

test('ambiguous first response and repeated attempts reuse one Feishu client_token across cold starts', async t => {
  const input = newBooking(), counts = {}, saved = new Map();
  const provider = feishuStub((id, fields) => {
    if (!saved.has(id)) {
      saved.set(id, fields);
      throw new Error('simulated lost response after write');
    }
    if (JSON.stringify(saved.get(id)) !== JSON.stringify(fields)) return Response.json({code: 1255006});
    return Response.json({code: 0, data: {record: {record_id: 'recRetry'}}});
  }, counts);
  const first = await serve(t, provider), second = await serve(t, provider);
  assert.equal((await first(input)).status, 503);
  for (const retry of [second, second, first]) {
    assert.deepEqual(JSON.parse((await retry(input)).text), {record_id: 'recRetry'});
  }
  assert.equal((await second({...input, name: '不同的测试数据'})).status, 409);
  assert.equal(saved.size, 1);
  assert.equal(counts.tokens, 2);
});

test('provider errors and missing IDs are never accepted or echoed', async t => {
  for (const [result, status] of [[{code: 1254003}, 502], [{code: 0, data: {record: {}}}, 502],
      [{code: 1254290}, 429], [{code: 1254072}, 400]]) {
    const booking = newBooking();
    const request = await serve(t, feishuStub(() => Response.json({...result, msg: booking.phone})));
    const reply = await request(booking);
    assert.equal(reply.status, status);
    assert.ok(!reply.text.includes(booking.phone) && !reply.text.includes('record_id'));
  }
});

test('the gateway limits callers, request size and dates before contacting Feishu', async t => {
  let calls = 0;
  const request = await serve(t, async () => { calls++; throw new Error(); });
  const input = newBooking();
  assert.equal((await request(null, {method: 'OPTIONS', body: undefined})).status, 204);
  const wrongSite = await request(input, {headers: {origin: 'https://other.invalid', 'Content-Type': 'application/json'}});
  assert.equal(wrongSite.status, 403);
  assert.equal(wrongSite.headers.get('access-control-allow-origin'), null);
  assert.equal((await request(input, {headers: {origin, 'Content-Type': 'text/plain'}})).status, 415);
  assert.equal((await request(null, {method: 'GET', body: undefined})).status, 405);
  assert.equal((await request(null, {body: 'x'.repeat(4097)})).status, 413);
  for (const overrides of [{device: 'sps'}, {request_id: 'not-a-uuid'}, {start_at: '2027-02-31T09:00:00+08:00'},
      {end_at: input.start_at}, {start_at: '2026-12-01T09:00:00+08:00'}, {end_at: '2030-01-01T09:00:00Z'},
      {phone: 'abc'}, {name: ''}]) {
    assert.equal((await request({...input, ...overrides})).status, 400);
  }
  for (let i = 0; i < 30; i++) await request({}, {body: '{}'});
  assert.equal((await request(input)).status, 429);
  assert.equal(calls, 0);
});

test('mapped Feishu columns, including overnight dates, are honored', async t => {
  const input = {...newBooking(), end_at: '2026-12-12T10:00+08:00'};
  const config = {...env, FEISHU_NAME_FIELD: '预约', FEISHU_START_FIELD: '开始',
    FEISHU_END_FIELD: '结束', FEISHU_PHONE_FIELD: '电话'};
  const request = await serve(t, feishuStub((id, fields) => {
    assert.deepEqual(fields, {预约: input.name + ' 2026-12-11 09:00–2026-12-12 10:00', 开始: Date.parse(input.start_at),
      结束: Date.parse(input.end_at), 电话: input.phone});
    return Response.json({code: 0, data: {record: {record_id: 'recMapped'}}});
  }), config);
  assert.equal((await request(input)).status, 200);
});
