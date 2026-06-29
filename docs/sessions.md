# Sessions

Each session stores a metadata file and a JSONL transcript in `.vibe/sessions`.

## Recovery And Resume

`ResumeService` builds a recovery report and a rehydrated continuation state from loaded session events. Recovery checks for missing or duplicate `session_start` events, unmatched or duplicate `tool_result` events, pending tool calls, missing final summaries, dropped unsupported events, and whether the transcript is safe to continue.

When a session contains a context build report, recovery preserves the latest context usage snapshot. The bounded resume prompt includes the last estimated context usage and whether compaction happened, so a follow-up run can continue with awareness of the last compact state.

Recovery remains append-only: old transcript files are not rewritten. `vibe resume <id> --continue` creates a follow-up session with parent provenance instead of mutating the original session.

Important event types:

- `session_start`
- `user`
- `context`
- `assistant_text`
- `tool_call`
- `tool_result`
- `approval`
- `patch`
- `command`
- `repair_round`
- `final`

Commands:

```bash
vibe resume <id>
vibe resume <id> --json
vibe resume <id> --continue
vibe resume <id> --continue --force
vibe trace <id> --format text
vibe trace <id> --format json
vibe trace <id> --format md
```

`vibe resume <id>` is read-only and renders a Markdown recovery report. `--json` exposes the recovery report, rehydrated messages, pending tool calls, context usage state, and bounded resume prompt. `--continue` refuses completed sessions unless `--force` is passed.
