import { setTimeout } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
export class DemoProvider {
  constructor(provider) { this.provider = provider; }
  async run({ message, history, sessionId, emit, signal }) {
    const id = sessionId || randomUUID();
    emit({ type: 'session', sessionId: id });
    const answer = `【模拟演示 · ${this.provider === 'claude' ? 'Claude' : 'Codex'}】\n\n收到：${message}\n\n${history.length ? `已从网关重建 ${history.length} 条历史消息。最近的用户消息：${history.filter(m => m.role === 'user').at(-1)?.content || '无'}。` : sessionId ? '继续使用当前引擎的会话。' : '已创建独立会话。'}\n\n这是确定性的模拟输出，用来观察引擎切换、流式传输和历史持久化；没有调用真实模型。`;
    for (const part of answer.match(/.{1,8}|\n/g)) {
      await setTimeout(18, undefined, { signal });
      emit({ type: 'text_delta', text: part });
    }
    return { sessionId: id, usage: null };
  }
  close() {}
}
