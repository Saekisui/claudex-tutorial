import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexAppServer } from '../src/providers/codex-runtime.js';

test('app-server transport correlates concurrent requests, decodes UTF-8, times out and restarts after exit', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'claudex-protocol-'));
  await writeFile(join(cwd, 'app-server'), `
    const rl = require('node:readline').createInterface({input: process.stdin});
    rl.on('line', line => {
      const m = JSON.parse(line); if (m.id == null || m.method === 'hang') return;
      if (m.method === 'crash') return process.exit(1);
      const result = m.method === 'thread/start' ? {thread:{id:'test-thread'}} : {echo:m.method,text:'你好'};
      setTimeout(() => {
        const bytes = Buffer.from(JSON.stringify({id:m.id,result})+'\\n');
        for(const byte of bytes) process.stdout.write(Buffer.from([byte]));
      }, m.method === 'slow' ? 20 : 0);
    });
  `);
  const runtime = new CodexAppServer({ codexPath: process.execPath, cwd, requestTimeoutMs: 500 });
  t.after(async () => { runtime.stop(); await rm(cwd, { recursive: true, force: true }); });
  const [slow, fast] = await Promise.all([runtime.request('slow'), runtime.request('fast')]);
  assert.equal(slow.echo, 'slow'); assert.equal(fast.text, '你好');
  await runtime.startThread({}); assert.equal(runtime.hasLoadedThread('test-thread'), true);
  await assert.rejects(runtime.request('hang'), /timed out/); assert.equal(runtime.pending.size, 0);
  await assert.rejects(runtime.request('crash'), /exited/); assert.equal(runtime.hasLoadedThread('test-thread'), false);
  assert.equal((await runtime.request('restarted')).echo, 'restarted');
});
