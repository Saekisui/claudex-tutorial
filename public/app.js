const $ = id => document.getElementById(id);
let provider = 'claude', busy = false, mode, chatId = localStorage.getItem('claudex-chat') || crypto.randomUUID();
localStorage.setItem('claudex-chat', chatId);
$('chat-label').textContent = chatId.slice(0, 8);
function select(value) {
  provider = value;
  document.querySelectorAll('[data-provider]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.provider === value)));
  for (const p of ['claude', 'codex']) $('route-' + p).classList.toggle('selected', p === value);
}
document.querySelectorAll('[data-provider]').forEach(b => b.onclick = () => select(b.dataset.provider));
function message(role, text, source = '') {
  $('messages').querySelector('.empty')?.remove();
  const node = document.createElement('div'); node.className = 'message ' + role;
  const label = document.createElement('small'); label.textContent = role === 'user' ? 'YOU' : source.toUpperCase();
  const content = document.createElement('span'); content.textContent = text;
  node.append(label, content); $('messages').append(node); $('messages').scrollTop = $('messages').scrollHeight; return content;
}
function log(event) { const li = document.createElement('li'); li.textContent = `${new Date().toLocaleTimeString()}  ${event}`; $('events').prepend(li); while ($('events').children.length > 12) $('events').lastChild.remove(); }
function setBusy(value) { busy = value; $('send').disabled = value; $('new-chat').disabled = value; $('stop').hidden = !value; document.querySelectorAll('[data-provider]').forEach(b => b.disabled = value); }
async function load() {
  try {
    const health = await fetch('/api/health').then(r => r.json()); mode = health.mode;
    $('mode').textContent = mode === 'demo' ? '● 模拟演示' : '● 真实引擎';
    $('mode-note').textContent = mode === 'demo' ? '当前为模拟演示，不调用真实模型。可以体验切换、流式输出与历史重建。' : '当前使用本机已登录的 CLI。消息会发送至选定引擎，可能消耗账户额度。';
    const chat = await fetch('/api/chats/' + chatId).then(r => r.json());
    for (const m of chat.messages || []) message(m.role, m.content, `${m.provider || ''}${m.status !== 'completed' ? ' · 未完成' : ''}`);
  } catch { $('status').textContent = '连接失败，请刷新'; }
}
$('new-chat').onclick = () => { localStorage.removeItem('claudex-chat'); location.reload(); };
$('example').onclick = () => { $('message').value = '为我的开源项目设计一个发布计划'; $('message').focus(); };
$('stop').onclick = () => fetch('/api/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId }) }).catch(() => { $('status').textContent = '停止失败'; });
$('message').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) $('composer').requestSubmit(); } };
$('composer').onsubmit = async e => {
  e.preventDefault(); if (busy || !$('message').value.trim()) return;
  const text = $('message').value.trim(); $('message').value = ''; setBusy(true);
  message('user', text); const output = message('assistant', '', provider + (mode === 'demo' ? ' · DEMO' : ''));
  $('status').textContent = '连接中'; $('duration').textContent = '—'; let terminal = false;
  try {
    const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, provider, message: text }) });
    if (!response.ok) throw new Error((await response.json()).error);
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (!frame.startsWith('data: ')) continue;
        const event = JSON.parse(frame.slice(6));
        if (event.type === 'text_delta') { output.textContent += event.text; $('messages').scrollTop = $('messages').scrollHeight; }
        else { log(event.type); }
        if (event.type === 'start') { $('status').textContent = '生成中'; $('rebuilt').textContent = event.rebuilt + ' 条'; }
        if (event.type === 'done') { terminal = true; $('status').textContent = '完成'; $('duration').textContent = (event.durationMs / 1000).toFixed(2) + ' s'; }
        if (event.type === 'error') throw new Error(event.error);
      }
    }
    if (!terminal) throw new Error('连接已断开，请重试');
  } catch (error) { $('status').textContent = '未完成'; const notice = document.createElement('p'); notice.className = 'error'; notice.textContent = error.message; output.append(notice); log('error'); }
  finally { setBusy(false); $('message').focus(); }
};
await load();
