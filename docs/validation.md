# Validation record

Local validation on 2026-09-20. Runtime: Node.js v24.16.0. Installed CLIs: Claude Code 2.1.251, Codex CLI 0.153.4. These are observed versions, not a guarantee of compatibility with every release.

## Automated checks

`npm test`: 8 tests passed.

- Same-provider reuse, A → B → A history reconstruction, persisted provider identity.
- Restart/resume policy and invalidation after configured model or runtime mode changes.
- Duplicate-turn locking, cancellation, partial-output persistence, exclusion of incomplete turns.
- HTTP serving, actual demo SSE, reload, invalid/missing IDs, provider validation, Origin rejection and private-file isolation.
- Codex early-event buffering, foreign-thread/stale-turn filtering, final snapshot deduplication and failed terminal state.
- Claude stream-json framing, split UTF-8 output, persistent process reuse and provider error handling.
- App-server subprocess handshake, concurrent request correlation, request timeout cleanup and recovery after process exit.

These use deterministic adapters and synthetic subprocesses, except the separate live smoke checks below. CI is configured for Node 22 and 24; hosted CI has not been run in this local session.

## Real-provider checks

No original application conversations or private prompts were used. Tests ran in the new runtime directory with synthetic inputs.

| Scenario | Observed result |
| --- | --- |
| Claude single response | Passed: expected marker, session returned |
| Codex single response | Passed: expected marker, thread returned |
| Claude → Claude | Passed: synthetic release identifier retained via native session |
| Claude → Codex | Passed: synthetic release identifier retained after history reconstruction |
| Fresh Claude reconstruction, synthetic two-message history | Passed |
| Claude → Codex → Claude | Incomplete: local default Claude model rejected final synthetic request with a provider safeguards error; reproduced once |

The last case is **not** claimed as a successful real-provider round trip. The gateway correctly reports failure, invalidates its cache and preserves incomplete status. The complete round-trip state policy passes deterministic regression tests, but real-provider behavior remains dependent on provider/model acceptance. No automatic model change or bypass is used.

## Browser review

Verified in the in-app browser: demo message submission, streaming response, switching to Codex with two messages replayed, and message persistence after reload. Inspected the narrow layout and preserved the mode notice and connection observer below the conversation. A fresh demo conversation is left open for review.

## Public-content check

`npm run check:public` passed for the new working files. Also reviewed for old product identifiers, personal path fragments and prior relationship-specific labels. The source archive excludes Git history, credentials, runtime directories and test conversations. Neither scan result certifies the old repository history or third-party copies.
