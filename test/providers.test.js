import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { CodexProvider } from '../src/providers/codex.js';
import { ClaudeProvider } from '../src/providers/claude.js';

function runtime() {
  const listeners = new Set();
  return {
    listeners, send(event) { for (const l of listeners) l(event); },
    async startThread() { return { thread: { id: 'thread' } }; },
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    async startTurn() {
      this.send({ method: 'item/agentMessage/delta', params: { threadId: 'foreign', turnId: 'turn', itemId: 'x', delta: 'LEAK' } });
      this.send({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'stale', itemId: 'x', delta: 'STALE' } });
      this.send({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn', itemId: 'x', delta: 'hello' } });
      this.send({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', item: { id: 'x', type: 'agentMessage', text: 'hello' } } });
      this.send({ method: 'turn/completed', params: { threadId: 'thread', turnId: 'turn', turn: { status: 'completed' } } });
      return { turn: { id: 'turn' } };
    }, stop() {}, async interruptTurn() {},
  };
}
test('Codex buffers pre-response events, filters foreign/stale turns and avoids duplicate final text', async () => {
  const r = runtime(), events = [], provider = new CodexProvider({ cwd: '.', runtime: r });
  await provider.run({ message: 'hi', history: [], signal: new AbortController().signal, emit: e => events.push(e) });
  assert.equal(events.filter(e => e.type === 'text_delta').map(e => e.text).join(''), 'hello');
  assert.equal(r.listeners.size, 0);
});
test('Codex failure after partial text is a failure, never success', async () => {
  const r = runtime();
  r.startTurn = async () => {
    queueMicrotask(() => r.send({ method: 'turn/completed', params: { threadId: 'thread', turnId: 'turn', turn: { status: 'failed' } } }));
    return { turn: { id: 'turn' } };
  };
  await assert.rejects(new CodexProvider({ cwd: '.', runtime: r }).run({ message: 'hi', history: [], signal: new AbortController().signal, emit() {} }), /failed/);
  assert.equal(r.listeners.size, 0);
});
test('Claude writes stream-json, reuses process, parses chunked Unicode, and surfaces result errors', async () => {
  let count = 0, args, proc;
  const provider = new ClaudeProvider({ cwd: '.', spawnProcess(executable, a) {
    count++; args = a; proc = new EventEmitter();
    proc.stdin = new PassThrough(); proc.stdout = new PassThrough(); proc.stderr = new PassThrough(); proc.kill = () => {};
    proc.stdin.on('data', input => {
      const value = JSON.parse(input);
      assert.equal(value.type, 'user');
      const data = Buffer.from(JSON.stringify({ type: 'stream_event', session_id: 'session', event: { delta: { type: 'text_delta', text: '你好' } } }) + '\n' + JSON.stringify({ type: 'result', session_id: 'session', is_error: value.message.content === 'fail', usage: { output_tokens: 2 } }) + '\n');
      for (const byte of data) proc.stdout.write(Buffer.from([byte]));
    }); return proc;
  } });
  const events = [];
  const options = { chatId: 'one', history: [], signal: new AbortController().signal, emit: e => events.push(e) };
  const first = await provider.run({ ...options, message: 'hello' });
  await provider.run({ ...options, sessionId: first.sessionId, message: 'again' });
  assert.equal(count, 1); assert.ok(args.includes('--print')); assert.ok(!args.includes('--dangerously-skip-permissions'));
  assert.equal(events.filter(e => e.type === 'text_delta').map(e => e.text).join(''), '你好你好');
  await assert.rejects(provider.run({ ...options, sessionId: first.sessionId, message: 'fail' }), /failed turn/);
  assert.equal(provider.processes.size, 0);
});
