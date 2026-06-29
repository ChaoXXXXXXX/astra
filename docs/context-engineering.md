# Context Engineering

VibeCoder does not load an entire repository into the prompt. It builds a compact repo map using file names, project type detection, test command detection, relevant grep results, memory, skill context, recent tool summaries, and verification state.

The context engine is budgeted. `context.tokenBudget` defines the estimated input budget and `context.compactWhenOverPercent` defines the compaction threshold. Context sections are accounted for by category:

- repository map
- file summaries
- symbols
- memory
- skills
- hook context
- recent tool results
- compact summary

When the estimated context exceeds the threshold, VibeCoder compacts optional high-volume sections first, especially recent tool results and skill bodies. It preserves the repository map, the highest-priority source summaries, related test context, and compact summary state.

## Context Build Report

`ContextBuilder` exposes a build report with selected files, package manager, test command, matched skills, memory sources, compact-summary reason, and a usage report. The agent loop stores this report in the session `context` event so traces can explain why context was selected and which sections were retained, compacted, or dropped.

The usage report includes:

- configured budget and compact threshold
- estimated tokens before and after compaction
- percentage of budget used
- tokens saved
- category totals
- per-section decisions

Compaction keeps:

- User goal and constraints.
- Files inspected.
- Current plan and decisions.
- Modified files.
- Verification errors and next repair step.

## Inspection

Use the read-only context inspection command to see what would be selected for a task without creating a session:

```bash
node dist/index.js context "fix auth login"
node dist/index.js context "fix auth login" --json
```

The JSON output includes selected files, repo map, compact summary status, and the full `ContextBuildReport`.
