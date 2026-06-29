# Context Management

VibeCoder builds bounded repository context instead of sending the whole workspace to the model.

## Main Source Files

- `src/context/ContextBuilder.ts`
- `src/context/RepoScanner.ts`
- `src/context/RelevanceRanker.ts`
- `src/context/FileSummarizer.ts`
- `src/context/Compactor.ts`
- `src/context/ContextUsage.ts`
- `src/context/ContextBudget.ts`
- `src/context/ContextBuildReport.ts`

## Runtime Flow

`ContextBuilder` scans files, ranks relevant paths, summarizes selected files, extracts symbols, detects package manager and tests, loads memory, matches skills, runs prompt hooks, renders a repo map, and optionally creates a compact summary.

It then turns the prompt surface into context sections and passes them through `ContextBudget`. The budget layer estimates tokens for repository map, file summaries, symbols, memory, skills, hook context, recent tool results, and compact summary. It retains required working context, compacts optional large sections, and drops low-priority optional sections only when compaction is insufficient.

## Build Report

The build report explains selected files, matched skills, memory sources, package manager, test command, compact-summary reason, and estimated usage. Trace output can show before/after token estimates, budget percentage, category totals, and per-section retain/compact/drop decisions.

`vibe context [task...] --json` runs the same context builder in read-only inspection mode and does not create a session.
