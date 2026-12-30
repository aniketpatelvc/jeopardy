const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { createAiRouter } = require('./ai');
const { createHostAuth, MAX_FAILURES } = require('../lib/hostAuth');
const { fakeClaude } = require('../lib/fakeClaude');

const PASSCODE = 'correct horse é';
const KEY = 'sk-ant-secret-key';

async function setup(t, { ask, env, passcode = PASSCODE, now } = {}) {
  const logged = [];
  const log = { warn: (...args) => logged.push(args.join(' ')) };
  const auth = createHostAuth({ passcode: () => passcode });
  const app = express();
  app.use(express.json());
  app.use('/api/ai', createAiRouter({ ask, auth, log, now, env: { ANTHROPIC_API_KEY: KEY, ...env } }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const call = async (method, url, { body, code = PASSCODE } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      headers: { ...(code && { 'x-host-passcode': encodeURIComponent(code) }), 'content-type': 'application/json' },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };
  const finish = async id => {
    for (;;) {
      const { body } = await call('GET', `/api/ai/jobs/${id}`);
      if (body.items.every(i => i.status === 'done' || i.status === 'failed')) return body;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  return { call, finish, logged };
}

const item = (id, extra) => ({ id, name: `Category ${id}`, prompt: '', ...extra });
const clues = prefix => [1, 2, 3, 4, 5].map(n => ({ clue: `${prefix} clue ${n}`, answer: `${prefix}${n}` }));

test('generating needs the passcode', async t => {
  let asked = 0;
  const { call } = await setup(t, { ask: async () => { asked++; } });
  for (const code of [null, 'wrong']) {
    assert.equal((await call('GET', '/api/ai/status', { code })).status, 401);
    assert.equal((await call('POST', '/api/ai/jobs', { code, body: { items: [item('c1')] } })).status, 401);
  }
  assert.equal(asked, 0);
  assert.equal((await call('GET', '/api/ai/status')).status, 200);
});

test('with no passcode set on the server, those routes stay closed', async t => {
  const { call } = await setup(t, { passcode: '' });
  assert.equal((await call('GET', '/api/ai/status', { code: '' })).status, 503);
  assert.equal((await call('POST', '/api/ai/jobs', { body: { items: [item('c1')] } })).status, 503);
});

test('guessing the passcode is cut off', async t => {
  const { call } = await setup(t);
  for (let i = 0; i < MAX_FAILURES; i++) assert.equal((await call('GET', '/api/ai/status', { code: `guess ${i}` })).status, 401);
  assert.equal((await call('GET', '/api/ai/status')).status, 429);
});

test('one failed category does not lose the others, and nothing secret is returned or logged', async t => {
  const claude = fakeClaude({ write: [clues('A'), clues('C')] });
  const { call, finish, logged } = await setup(t, {
    ask: async params => {
      if (params.messages[0].content.includes('Category bad')) {
        throw new Anthropic.AuthenticationError(401, { error: { message: `invalid x-api-key ${KEY}` } }, `bad key ${KEY}`, new Headers());
      }
      return claude.ask(params);
    }
  });
  const started = await call('POST', '/api/ai/jobs', { body: { items: [item('a'), item('bad'), item('c')] } });
  assert.equal(started.status, 202);
  assert.equal(started.body.left, 37);
  const { items, left } = await finish(started.body.id);
  assert.deepEqual(items.map(i => i.status), ['done', 'failed', 'done']);
  assert.equal(items[0].clues.length, 5);
  assert.match(items[1].error, /ANTHROPIC_API_KEY/);
  assert.equal(left, 38, 'a category Claude never answered is not counted');
  assert.ok(!JSON.stringify(items).includes(KEY));
  assert.ok(logged.length && !logged.join().includes(KEY));
  assert.ok(!JSON.stringify((await call('GET', '/api/ai/status')).body).includes(KEY));
});

test('the daily limit holds, and resets the next day', async t => {
  let time = Date.parse('2026-12-30T10:00:00Z');
  const claude = fakeClaude({ write: [clues('A'), clues('B'), clues('C')] });
  const { call, finish } = await setup(t, { ask: claude.ask, env: { DAILY_GENERATION_LIMIT: '2' }, now: () => time });
  const two = { items: [item('a'), item('b')] };
  const first = await call('POST', '/api/ai/jobs', { body: two });
  await finish(first.body.id);
  const refused = await call('POST', '/api/ai/jobs', { body: { items: [item('c')] } });
  assert.equal(refused.status, 429);
  assert.match(refused.body.error, /limit/);
  time += 24 * 60 * 60 * 1000;
  assert.equal((await call('GET', '/api/ai/status')).body.left, 2);
  const next = await call('POST', '/api/ai/jobs', { body: { items: [item('c')] } });
  assert.equal(next.status, 202);
  await finish(next.body.id);
});

test('the model comes from a setting, and a missing key or a bad request is refused', async t => {
  const claude = fakeClaude({ write: [clues('A')] });
  const { call, finish } = await setup(t, { ask: claude.ask, env: { CLAUDE_MODEL: 'claude-haiku-5-5', CLAUDE_CHECK_MODEL: 'claude-opus-5-6' } });
  await finish((await call('POST', '/api/ai/jobs', { body: { items: [item('a')] } })).body.id);
  // The writer follows the setting; a pricier model than Sonnet is ignored
  assert.ok(claude.calls.length && claude.calls.every(c => c.model === 'claude-haiku-5-5'));
  for (const items of [[], [item('a', { name: ' ' })], [item('a', { personal: true })], [item('a'), item('a')], Array.from({ length: 14 }, (_, i) => item(`c${i}`))]) {
    assert.equal((await call('POST', '/api/ai/jobs', { body: { items } })).status, 400);
  }
  assert.equal((await call('GET', '/api/ai/jobs/unknown')).status, 404);

  const keyless = await setup(t, { env: { ANTHROPIC_API_KEY: '' } });
  assert.equal((await keyless.call('GET', '/api/ai/status')).body.ready, false);
  assert.equal((await keyless.call('POST', '/api/ai/jobs', { body: { items: [item('a')] } })).status, 503);
});

test('a request sent again after a lost connection gets the same job, and is not counted twice', async t => {
  const claude = fakeClaude({ write: [clues('A')] });
  const { call, finish } = await setup(t, { ask: claude.ask, env: { DAILY_GENERATION_LIMIT: '1' } });
  const body = { id: 'a1b2c3d4e5f60718', items: [item('a')] };
  const first = await call('POST', '/api/ai/jobs', { body });
  const again = await call('POST', '/api/ai/jobs', { body });
  assert.deepEqual([first.status, again.status, first.body.id, again.body.id], [202, 202, body.id, body.id]);
  assert.equal(again.body.left, 0);
  assert.equal((await finish(body.id)).items[0].status, 'done');
  assert.equal(claude.solves().length, 1);
});
