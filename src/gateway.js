import { randomUUID } from 'node:crypto';
import { turnContext } from './store.js';

export class Gateway {
  constructor({ store, providers, models = {}, mode = 'demo', timeoutMs = 120000 }) {
    Object.assign(this, { store, providers, models, mode, timeoutMs });
    this.active = new Map();
  }
  async run({ chatId, provider, message }, emit, clientSignal) {
    this.store.path(chatId);
    if (!Object.hasOwn(this.providers, provider)) throw Object.assign(new Error('Unknown provider'), { status: 400 });
    if (typeof message !== 'string' || !message.trim() || message.length > 16000) throw Object.assign(new Error('Message must contain 1–16000 characters'), { status: 400 });
    if (this.active.has(chatId)) throw Object.assign(new Error('A turn is already running'), { status: 409 });
    const controller = new AbortController();
    this.active.set(chatId, controller);
    const abort = () => controller.abort(new Error('Interrupted'));
    clientSignal?.addEventListener('abort', abort, { once: true });
    if (clientSignal?.aborted) abort();
    const timer = setTimeout(() => controller.abort(new Error('Turn timed out')), this.timeoutMs);
    let chat, user, answer = '', terminal = false;
    const started = Date.now();
    const forward = event => {
      if (terminal) return;
      if (event.type === 'text_delta') answer += event.text;
      emit({ ...event, provider });
    };
    try {
      chat = await this.store.load(chatId);
      // Mode is part of the cache key: mock IDs must never reach a real CLI.
      if (chat.mode !== this.mode) delete chat.session;
      chat.mode = this.mode;
      const model = this.models[provider] || '';
      const context = turnContext(chat, provider, model);
      // Persist invalidation before invoking an engine, so a crash cannot reuse stale state.
      delete chat.session;
      user = { id: randomUUID(), role: 'user', content: message.trim(), status: 'pending', createdAt: new Date().toISOString() };
      chat.messages.push(user);
      await this.store.save(chat);
      forward({ type: 'start', mode: this.mode, model: model || 'CLI default', rebuilt: context.rebuilt });
      const result = await this.providers[provider].run({ chatId, message: user.content, ...context, emit: forward, signal: controller.signal });
      if (controller.signal.aborted) throw controller.signal.reason;
      user.status = 'completed';
      chat.messages.push({ id: randomUUID(), role: 'assistant', content: answer, provider, model, status: 'completed', usage: result.usage, durationMs: Date.now() - started });
      chat.session = { provider, model, id: result.sessionId };
      await this.store.save(chat);
      terminal = true;
      emit({ type: 'done', provider, usage: result.usage, durationMs: Date.now() - started });
    } catch (error) {
      terminal = true;
      if (chat && user) {
        user.status = 'failed'; delete chat.session;
        if (answer) chat.messages.push({ id: randomUUID(), role: 'assistant', content: answer, provider, status: 'interrupted' });
        await this.store.save(chat);
      }
      throw error;
    } finally {
      clearTimeout(timer); clientSignal?.removeEventListener('abort', abort); this.active.delete(chatId);
    }
  }
  stop(chatId) { this.active.get(chatId)?.abort(new Error('Interrupted')); }
  close() { for (const id of this.active.keys()) this.stop(id); for (const p of Object.values(this.providers)) p.close(); }
}
