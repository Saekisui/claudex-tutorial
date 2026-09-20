# Design notes

## Extraction, not a new model wrapper

The app-server JSON-RPC client was extracted from the original application's `codex-runtime.js`. The Claude subprocess lifecycle and Codex turn/event handling were separated from the original monolithic server and rewritten against a small common adapter interface. Product-specific prompts, memory retrieval, personal state, integrations and logs were not imported.

Each adapter implements `run({chatId, message, history, sessionId, emit, signal})` and returns `{sessionId, usage}`. Gateway owns persistence and terminal status; adapters own protocol semantics. The frontend consumes normalized events, never provider-native payloads.

## Conversation state

Messages carry role, content and completion status. Assistant messages additionally carry provider, configured model, usage and elapsed time. The active session cache contains provider, model and a native ID. Provider identity is persisted with each response and never inferred from the current UI toggle.

| Transition | Behavior |
| --- | --- |
| A → A, same configured model | Reuse native session; send only new user message |
| A → B | Start B session with completed application history |
| A → B → A | Start fresh A session with history including B's responses |
| Restart | Resume persisted native ID; Claude starts a resumed process, Codex reloads thread |
| Error / cancellation | Mark turn incomplete, discard session cache, rebuild on next request |
| Model or demo/live change | Invalidate native cache |

A session pointer is removed from disk before each provider call and restored only after successful completion. A crash during generation therefore causes reconstruction instead of resuming uncertain native state. Atomic rename prevents half-written JSON; this is not a database transaction or multi-process lock. One gateway process must own each data directory.

History is serialized as explicit role/content data. Replaying a transcript cannot reproduce a provider's hidden state, native tool results or system-priority messages. Full replay has a cost proportional to history length and may hit the model context limit; no silent truncation is performed.

## Normalized SSE

POST `/api/chat` accepts `{chatId, provider, message}`. `provider` is `claude` or `codex`. Invalid input is rejected before a stream starts. Runtime failures after headers produce an `error` event.

| Event | Fields | Meaning |
| --- | --- | --- |
| start | provider, mode, model, rebuilt | Accepted turn; number of replayed messages |
| session | provider, sessionId | Native handle, never a credential |
| text_delta | provider, text | Append text |
| tool | provider, name, status | Codex completed tool metadata; no arguments/results exposed |
| done | provider, usage, durationMs | Persisted successful turn |
| error | error | Failed or interrupted turn; no done event |

POST `/api/stop` accepts `{chatId}`. GET `/api/chats/:id` returns application messages. GET `/api/health` identifies mode. Tool support is intentionally asymmetric: Claude tools are disabled for this showcase; Codex can emit read-only tool status. Raw reasoning is not forwarded.

## Failure handling

Each conversation has one in-flight turn. A second request gets 409. Browser disconnect aborts the active turn. A two-minute generation deadline requests cancellation. Claude cancellation retires the process; Codex requests `turn/interrupt`. CLI startup requests have a separate 30-second timeout and may take that long to settle a cancellation during initialization. Native processes and pending requests are cleaned up on shutdown or exit.

Codex subscriptions filter thread and turn IDs. Events arriving before the turn ID response are queued, then matched before delivery. A final agent-message snapshot is used only if its item has not already produced deltas.

## Security scope

HTTP binds only to 127.0.0.1, checks Host and Origin, requires JSON for mutations and serves only three allowlisted static files. JSON payload size and message length are bounded. UI content uses text nodes rather than model HTML. Detailed CLI stderr is withheld from the browser.

These protections do not make this a public hosted service. Anyone with local access can read local histories; the gateway has no login. CLI user configuration and operating-system read access remain outside this gateway's isolation guarantees. Use a dedicated user/container for a clean real-provider environment. No authentication tokens are read or copied by the extraction.
