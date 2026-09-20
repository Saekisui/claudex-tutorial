import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { Gateway } from '../src/gateway.js';
import { makeServer } from '../src/server.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'claudex-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: new Store(dir) };
}
function engines(calls) {
  return Object.fromEntries(['claude', 'codex'].map(provider => [provider, {
    async run(input) { calls.push({ provider, ...input }); input.emit({ type: 'text_delta', text: 'answer' }); return { sessionId: provider + '-' + calls.length, usage: null }; }, close() {},
  }]));
}
test('A → A → B → A: reuse only current engine; rebuild complete cross-provider history', async t => {
  const { store } = await fixture(t), calls = [];
  const gateway = new Gateway({ store, providers: engines(calls) });
  for (const provider of ['claude', 'claude', 'codex', 'claude']) await gateway.run({ chatId: 'one', provider, message: 'hello' }, () => {});
  assert.deepEqual(calls.map(c => c.rebuilt), [0, 0, 4, 6]);
  assert.equal(calls[1].sessionId, 'claude-1');
  assert.equal(calls[3].sessionId, undefined);
  assert.equal(calls[3].history.at(-1).content, 'answer');
  assert.deepEqual((await store.load('one')).messages.filter(m => m.role === 'assistant').map(m => m.provider), ['claude', 'claude', 'codex', 'claude']);
});
test('restart resumes durable session; model and mode changes invalidate it', async t => {
  const { store } = await fixture(t), calls = [], providers = engines(calls);
  await new Gateway({ store, providers }).run({ chatId: 'one', provider: 'codex', message: 'one' }, () => {});
  await new Gateway({ store, providers }).run({ chatId: 'one', provider: 'codex', message: 'two' }, () => {});
  assert.equal(calls[1].sessionId, 'codex-1');
  await new Gateway({ store, providers, mode: 'live' }).run({ chatId: 'one', provider: 'codex', message: 'three' }, () => {});
  assert.equal(calls[2].sessionId, undefined);
  await new Gateway({ store, providers, mode: 'live', models: { codex: 'another' } }).run({ chatId: 'one', provider: 'codex', message: 'four' }, () => {});
  assert.equal(calls[3].rebuilt, 6);
});
test('stop releases lock, records partial answer, invalidates native cache and excludes incomplete turn', async t => {
  const { store } = await fixture(t), calls = [];
  let entered;
  const ready = new Promise(r => entered = r);
  const providers = engines(calls);
  providers.claude.run = async ({ signal, emit }) => {
    emit({ type: 'text_delta', text: 'partial' }); entered();
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  const gateway = new Gateway({ store, providers });
  const pending = gateway.run({ chatId: 'one', provider: 'claude', message: 'unfinished' }, () => {});
  await ready;
  await assert.rejects(gateway.run({ chatId: 'one', provider: 'codex', message: 'racing' }, () => {}), e => e.status === 409);
  gateway.stop('one'); await assert.rejects(pending, /Interrupted/);
  const chat = await store.load('one');
  assert.equal(chat.session, undefined); assert.equal(chat.messages[1].status, 'interrupted');
  await gateway.run({ chatId: 'one', provider: 'codex', message: 'retry' }, () => {});
  assert.equal(calls[0].history.length, 0); assert.equal(gateway.active.size, 0);
});
test('HTTP serves demo, SSE, reload and rejects traversal / cross-origin / invalid input', async t => {
  const { dir } = await fixture(t);
  const { server } = await makeServer({ dataDir: dir });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (value, headers = {}) => fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(value) });
  assert.match(await (await fetch(base)).text(), /Claudex/);
  assert.equal((await post({ provider: 'claude', message: 'hi' })).status, 400);
  assert.equal((await post({ chatId: '../private', provider: 'claude', message: 'hi' })).status, 400);
  assert.equal((await post({ chatId: 'x', provider: '__proto__', message: 'hi' })).status, 400);
  assert.equal((await post({ chatId: 'x', provider: 'claude', message: 'hi' }, { Origin: 'https://external.example' })).status, 403);
  const response = await post({ chatId: 'x', provider: 'claude', message: 'hello' });
  const events = (await response.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.equal(events[0].type, 'start'); assert.equal(events.at(-1).type, 'done');
  const chat = await fetch(base + '/api/chats/x').then(r => r.json());
  assert.equal(chat.messages.length, 2); assert.equal(chat.messages[1].provider, 'claude');
  assert.equal((await fetch(base + '/.env')).status, 404);
});
