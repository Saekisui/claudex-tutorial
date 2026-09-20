import { spawn } from "child_process";

const TOOL_ITEM_TYPES = new Set([
  "commandExecution",
  "command_execution",
  "fileChange",
  "file_change",
  "mcpToolCall",
  "mcp_tool_call",
  "webSearch",
  "web_search",
]);

export class CodexAppServer {
  constructor({ codexPath, cwd, onStderr = null, requestTimeoutMs = 30000 }) {
    this.codexPath = codexPath;
    this.cwd = cwd;
    this.onStderr = onStderr;
    this.requestTimeoutMs = requestTimeoutMs;
    this.process = null;
    this.readyPromise = null;
    this.buffer = "";
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.loadedThreads = new Set();
    this.startedAt = null;
  }

  async ensureReady() {
    if (!this.readyPromise) this.readyPromise = this.#start();
    try {
      await this.readyPromise;
    } catch (error) {
      this.readyPromise = null;
      throw error;
    }
  }

  async request(method, params = {}) {
    await this.ensureReady();
    return this.#requestRaw(method, params);
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  hasLoadedThread(threadId) {
    return this.loadedThreads.has(threadId);
  }

  async startThread(params) {
    const result = await this.request("thread/start", params);
    const threadId = result?.thread?.id;
    if (threadId) this.loadedThreads.add(threadId);
    return result;
  }

  async resumeThread(threadId, params = {}) {
    if (this.loadedThreads.has(threadId)) return { thread: { id: threadId } };
    const result = await this.request("thread/resume", { threadId, ...params });
    const resumedId = result?.thread?.id || threadId;
    this.loadedThreads.add(resumedId);
    return result;
  }

  startTurn(threadId, input, params = {}) {
    return this.request("turn/start", { threadId, input, ...params });
  }

  interruptTurn(threadId, turnId) {
    return this.request("turn/interrupt", { threadId, turnId });
  }

  stop() {
    if (this.process && !this.process.killed) this.process.kill("SIGTERM");
  }

  async #start() {
    const proc = spawn(this.codexPath, ["app-server", "--stdio"], {
      cwd: this.cwd,
      env: { ...process.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.process = proc;
    this.startedAt = Date.now();
    this.buffer = "";

    proc.stdout.setEncoding("utf8");
    proc.stdin.on("error", (error) => this.#onExit(proc, error));
    proc.stdout.on("data", (chunk) => this.#onData(chunk));
    proc.stderr.on("data", (chunk) => this.onStderr?.(chunk.toString()));
    proc.on("error", (error) => this.#onExit(proc, error));
    proc.on("close", (code, signal) => {
      if (this.process === proc) this.#onExit(proc, new Error(`Codex app-server exited (${signal || code})`));
    });

    await this.#requestRaw("initialize", {
      clientInfo: {
        name: "claudex_gateway",
        title: "Claudex Gateway",
        version: "1.0.0",
      },
    });
    this.#send({ method: "initialized" });
  }

  #requestRaw(method, params) {
    if (!this.process || this.process.killed) return Promise.reject(new Error("Codex app-server is not running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex app-server request timed out: ${method}`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timeout, method });
      this.#send({ method, id, params });
    });
  }

  #send(message) {
    this.process.stdin.write(JSON.stringify(message) + "\n");
  }

  #onData(chunk) {
    this.buffer += chunk.toString();
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try { this.#onMessage(JSON.parse(line)); }
      catch { /* stdout is protocol JSONL; ignore non-protocol diagnostics. */ }
    }
  }

  #onMessage(message) {
    if (message.id != null && !message.method) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timeout);
      if (message.error) pending.reject(new Error(message.error.message || `${pending.method} failed`));
      else pending.resolve(message.result);
      return;
    }

    if (message.id != null && message.method) {
      // This demo does not implement interactive permission prompts.
      // Return a protocol error for unsupported interactive elicitations instead of hanging.
      this.#send({
        id: message.id,
        error: { code: -32601, message: `Unsupported app-server request: ${message.method}` },
      });
      return;
    }

    if (message.method) {
      for (const listener of this.listeners) {
        try { listener(message); }
        catch (error) { this.onStderr?.(`listener failed: ${error.message}`); }
      }
    }
  }

  #onExit(proc, error) {
    if (this.process !== proc) return;
    this.process = null;
    this.startedAt = null;
    this.readyPromise = null;
    this.loadedThreads.clear();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
    for (const listener of this.listeners) {
      try { listener({ method: "app-server/exited", params: { error } }); }
      catch (listenerError) { this.onStderr?.(`exit listener failed: ${listenerError.message}`); }
    }
  }
}

export function codexReasoningText(item = {}) {
  if (item.type !== "reasoning") return "";
  if (typeof item.text === "string") return item.text;
  if (typeof item.summary === "string") return item.summary;
  if (Array.isArray(item.summary)) {
    return item.summary
      .map((part) => typeof part === "string" ? part : part?.text || "")
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function codexAgentText(item = {}) {
  return (item.type === "agentMessage" || item.type === "agent_message") && typeof item.text === "string"
    ? item.text
    : "";
}

export function codexToolDescriptor(item = {}) {
  if (!item.id || !TOOL_ITEM_TYPES.has(item.type)) return null;

  if (item.type === "commandExecution" || item.type === "command_execution") {
    return {
      id: item.id,
      name: "Bash",
      input: { command: item.command || "" },
    };
  }

  if (item.type === "fileChange" || item.type === "file_change") {
    const filePath = item.path || item.file_path || item.changes?.[0]?.path || "";
    return {
      id: item.id,
      name: "Edit",
      input: { file_path: filePath },
    };
  }

  if (item.type === "webSearch" || item.type === "web_search") {
    return {
      id: item.id,
      name: "WebSearch",
      input: { query: item.query || "" },
    };
  }

  const server = item.server || item.serverName || item.server_name || "mcp";
  const tool = item.tool || item.toolName || item.name || "tool";
  return {
    id: item.id,
    name: `${server}.${tool}`,
    input: item.arguments || item.input || {},
  };
}
