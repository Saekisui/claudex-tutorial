import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { Store } from './store.js';
import { Gateway } from './gateway.js';
import { DemoProvider } from './providers/demo.js';
import { ClaudeProvider } from './providers/claude.js';
import { CodexProvider } from './providers/codex.js';

const root = fileURLToPath(new URL('../', import.meta.url));
export async function makeServer({ mode = 'demo', dataDir = join(root, '.data', mode), providers } = {}) {
  if (!['demo', 'live'].includes(mode)) throw new Error('GATEWAY_MODE must be demo or live');
  const cwd = join(root, '.runtime');
  await mkdir(cwd, { recursive: true });
  const models = { claude: process.env.CLAUDE_MODEL || '', codex: process.env.CODEX_MODEL || '' };
  providers ||= mode === 'demo' ? { claude: new DemoProvider('claude'), codex: new DemoProvider('codex') } : {
    claude: new ClaudeProvider({ cwd, executable: process.env.CLAUDE_PATH || 'claude', model: models.claude }),
    codex: new CodexProvider({ cwd, executable: process.env.CODEX_PATH || 'codex', model: models.codex }),
  };
  const store = new Store(dataDir), gateway = new Gateway({ store, providers, models, mode });
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    try {
      const expectedHost = `127.0.0.1:${server.address().port}`;
      if (req.headers.host !== expectedHost) return json(403, { error: 'Use the 127.0.0.1 URL printed by the server' });
      if (req.headers.origin && req.headers.origin !== `http://${expectedHost}`) return json(403, { error: 'Cross-origin requests are not allowed' });
      const path = new URL(req.url, `http://${expectedHost}`).pathname;
      if (req.method === 'GET' && path === '/api/health') return json(200, { mode, providers: ['claude', 'codex'] });
      if (req.method === 'GET' && path.startsWith('/api/chats/')) {
        const chat = await store.load(decodeURIComponent(path.slice(11)));
        return json(200, { id: chat.id, messages: chat.messages });
      }
      if (req.method === 'POST' && (path === '/api/chat' || path === '/api/stop')) {
        if (!req.headers['content-type']?.startsWith('application/json')) return json(415, { error: 'JSON required' });
        const chunks = []; let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 65536) return json(413, { error: 'Request too large' });
          chunks.push(chunk);
        }
        let input;
        try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(400, { error: 'Invalid JSON' }); }
        if (!input || typeof input !== 'object') return json(400, { error: 'JSON object required' });
        store.path(input.chatId);
        if (path === '/api/stop') { gateway.stop(input.chatId); return json(200, { ok: true }); }
        const client = new AbortController();
        res.on('close', () => { if (!res.writableEnded) client.abort(); });
        const send = event => {
          if (res.destroyed) return;
          if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        try { await gateway.run(input, send, client.signal); }
        catch (e) {
          if (!res.headersSent) return json(e.status || 500, { error: e.publicMessage || (e.status ? e.message : 'Turn failed. Check local CLI login and configuration.') });
          send({ type: 'error', error: client.signal.aborted ? 'Disconnected' : e.publicMessage || (/Interrupted|timed out/.test(e.message) ? e.message : 'Turn failed. Check local CLI login and configuration.') });
        }
        return res.end();
      }
      const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
      if (req.method === 'GET' && Object.hasOwn(files, path)) {
        const [file, type] = files[path];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(await readFile(join(root, 'public', file)));
      }
      json(404, { error: 'Not found' });
    } catch (e) {
      if (!res.headersSent) json(e.status || 500, { error: e.status ? e.message : 'Internal error' });
      else res.end();
    }
  });
  server.on('close', () => gateway.close());
  return { server, gateway };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, gateway } = await makeServer({ mode: process.env.GATEWAY_MODE || 'demo' });
  server.listen(Number(process.env.PORT || 4317), '127.0.0.1', () => console.log(`Claudex (${process.env.GATEWAY_MODE || 'demo'}): http://127.0.0.1:${server.address().port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { gateway.close(); server.close(); });
}
