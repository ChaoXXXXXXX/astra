# Session, Trace, And Resume

Sessions are stored as metadata plus append-only JSONL events under `.vibe/sessions`.

## Main Source Files

- `src/session/SessionStore.ts`
- `src/session/JsonlTranscript.ts`
- `src/session/SessionRehydrator.ts`
- `src/session/ResumeService.ts`
- `src/session/SessionRecovery.ts`
- `src/trace/TraceFormatter.ts`
- `src/trace/TraceReader.ts`

## Runtime Flow

`SessionStore.create()` writes metadata and a `session_start` event. `append()` writes timestamped JSONL events. `SessionRehydrator` reconstructs model messages, pending tool calls, resume point, last context, last verification, dropped event diagnostics, and a bounded resume prompt. `ResumeService` loads the session and returns both the recovery report and rehydrated state. `TraceFormatter` renders text, Markdown, and JSON from the same session evidence.

Prompt and model accounting are stored as normal session events:

- `prompt`: prompt profile, version, section names, and estimated prompt tokens.
- `model_fallback`: fallback switch evidence when a model fails before output.
- `model_usage`: provider-reported or normalized token usage plus optional configured cost estimate.

Trace output aggregates these events so a session can be inspected without reading raw JSONL.

## Recovery Rules

Recovery reports identify missing `session_start`, duplicate starts, unmatched and duplicate `tool_result` events, pending tool calls, missing user/final events, completed sessions, and unsupported events ignored during reconstruction.

Completed sessions are recoverable but not continuable by default. Interrupted sessions can be continued with `vibe resume <id> --continue`, which creates a follow-up session with `resume_from` provenance instead of rewriting the parent transcript.
