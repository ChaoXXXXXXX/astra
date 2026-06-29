# Astra

Astra is a local coding agent runtime for real repositories. It can inspect codebases, build bounded context, call tools, apply patches after permission checks, run tests, persist sessions, resume work, load skills, execute hooks, connect custom tools, and run external processes through an optional Docker sandbox.

The model does not directly touch your filesystem or shell. Astra puts the model inside a controlled runtime: context selection, tool schemas, permission checks, patch application, verification, trace logging, and session recovery all stay in the host system.

## Project Map

- `src/agent`: prompt construction, model loop, verification repair, and subagents.
- `src/tools`: built-in and custom tool registry, schemas, and execution.
- `src/mcp`: local stdio MCP server discovery and tool adapters.
- `src/plugins`: local plugin install, enable/disable, tools, skills, and MCP server contributions.
- `src/sandbox`: Docker-backed external process sandboxing and status checks.
- `src/permission`: permission modes, approvals, path checks, and command classification.
- `src/context`: repo scanning, ranking, summarization, budgeted compaction, usage accounting, and context build reports.
- `src/model`: provider adapters and fallback model routing.
- `src/cost`: configured token usage cost estimation.
- `src/session`: append-only session storage, resume, and recovery reports.
- `src/tasks`: local background task and subagent work registry.
- `src/memory`: project, learned, and scoped memory management.
- `src/trace`: text, JSON, and Markdown trace rendering.
- `docs/analysis`: source-backed architecture and mechanism analysis.

## Quick Start

```bash
pnpm install
pnpm build
astra
```

Bare `astra` starts the natural-language coding session in the current repository and auto-initializes `.vibe` on first run. After it opens, describe the change you want in normal language. Tab completes chat slash commands such as `/plan` and `/review`, plus subagent mentions such as `@ReviewAgent`.

`vibe` remains available as a compatibility alias.

For the product workbench surface, use:

```bash
astra tui
```

The TUI workbench keeps the agent loop, sessions, context, MCP, plugins, models, and cost controls in one interactive terminal surface.

## Local CLI Install Check

```bash
pnpm build
pnpm smoke:install
pnpm smoke:custom-tools
node dist/index.js doctor
node dist/index.js config get model.provider
```

`pnpm smoke:install` checks the package `bin`, Node engine, build script, smoke script contract, and built `dist/index.js`. `pnpm smoke:custom-tools` runs the built CLI against a temporary Local TypeScript tool and OpenAPI import.

## DeepSeek Smoke Test

```bash
export DEEPSEEK_API_KEY="your-key"
pnpm smoke:deepseek
pnpm smoke:deepseek-agent
```

`pnpm smoke:deepseek` verifies OpenAI-compatible streaming tool calling against DeepSeek. `pnpm smoke:deepseek-agent` verifies the built CLI's `@ReviewAgent` entrypoint against DeepSeek in a temporary workspace. Neither command prints the API key. If `DEEPSEEK_API_KEY` is not set, they exit with a clear message and do not attempt a network request.

## Custom Tools

Project tools live under `.vibe/tools.yaml`, `.vibe/tools/http-tools.json`, `.vibe/mcp.json`, and `.vibe/plugins/<name>/plugin.json`; all of them enter the same registry, schema validation, hooks, and permission guard as built-in tools.

Local ESM/TypeScript tool:

```yaml
tools:
  - type: local
    name: uppercase_local
    description: Uppercase text.
    module: .vibe/tools/local/uppercase.ts
    export: default
    permission: auto
    readOnly: true
    inputSchema:
      type: object
      properties:
        text:
          type: string
      required: [text]
```

```ts
export default async function uppercase(input: { text: string }) {
  return { content: input.text.toUpperCase() };
}
```

OpenAPI import:

```bash
node dist/index.js tools import-openapi ./openapi.yaml
node dist/index.js tools list
node dist/index.js tools test getUser '{"id":"123"}'
```

## MCP And Plugins

Local MCP stdio servers live in `.vibe/mcp.json`:

```json
{
  "servers": {
    "echo": {
      "enabled": true,
      "command": "node",
      "args": [".vibe/mcp/echo-server.mjs"],
      "permission": "ask",
      "readOnly": false
    }
  }
}
```

```bash
node dist/index.js mcp list
node dist/index.js mcp tools echo
node dist/index.js mcp test echo echo '{"text":"hello"}'
```

Local plugins live under `.vibe/plugins/<name>/plugin.json` and can contribute tools, skills, and MCP servers. This build supports local install and toggling only; it does not include a remote marketplace, OAuth, auto-update, Streamable HTTP, or legacy SSE.

```bash
node dist/index.js plugins install-local ./my-plugin
node dist/index.js plugins list
node dist/index.js plugins disable my-plugin
node dist/index.js plugins enable my-plugin
```

## Background Tasks And Subagents

Subagent work is recorded in a local background task registry under `.vibe/tasks`. The runtime supports both single subagent delegation through the `run_subagent` tool and parallel team delegation through `run_subagents`, which starts selected agents concurrently and aggregates their findings.

```bash
node dist/index.js tasks list
node dist/index.js tasks show <task-id>
node dist/index.js agents profiles
node dist/index.js agents run "inspect auth flow"
node dist/index.js agents run --agents ExploreAgent,ReviewAgent "inspect auth flow"
node dist/index.js agents list
node dist/index.js agents show <task-id>
node dist/index.js agents compare <task-id>
node dist/index.js agents cancel <task-id>
```

The current task registry is local and append-only per task. It does not include tmux/iTerm panes, remote teammates, or mailbox messaging, but it gives the TUI and CLI an inspectable agent-team surface.

Project-defined subagents live in `.vibe/agents/<Name>.md`. The optional frontmatter supports `description`, `mode`, `tools`, and `allowMutatingTools`; the Markdown body becomes the agent instruction. The main agent advertises these profiles to `run_subagent` and `run_subagents`, so custom agents are discoverable during normal delegation.

```markdown
---
description: Security review for auth and authorization changes.
mode: plan
tools:
  - grep
---
Inspect auth and authorization risks. Never modify files.
```

Run custom agents with the same team command:

```bash
node dist/index.js agents profiles
node dist/index.js agents run --agents SecurityAgent,ReviewAgent "inspect auth flow"
node dist/index.js @SecurityAgent "inspect auth flow"
```

`agents list` and `/agents` render an Agent Board with running/complete/failed counts, per-agent team member state when available, and the latest task event. `/agents profiles` lists built-in and project-defined profiles. The fullscreen TUI auto-refreshes the Agents and Tasks panels while they are open. You can also mention an agent directly with `@ReviewAgent inspect current changes` from bare CLI, interactive chat, or fullscreen TUI; in the fullscreen TUI, `@R<Tab>` completes matching subagent names. Bare chat and TUI turns print a per-turn activity summary such as elapsed time, files read, searches, shell commands, tools, and tokens. In bare interactive chat, press `Ctrl-C` while an agent turn is running to cancel the active turn without exiting the session.

## Permission Rules

Permission approval now has a persistent local rule layer under `.vibe/permissions.json`. Rules can allow or deny tools globally or only when the serialized tool input contains a pattern.

```bash
node dist/index.js permissions list
node dist/index.js permissions allow write_file README.md
node dist/index.js permissions deny run_command "rm -rf"
node dist/index.js permissions clear
node dist/index.js config set permissions.mode yolo
```

Persistent rules are loaded into the same approval path used by `ToolExecutor`, before prompting. The fullscreen TUI also installs an inline approval modal: `[y]` allows once, `[a]` always allows, `[n]` denies, and `[d]` shows a diff when one is available.

Inside the TUI, `/permissions trust` switches to `yolo`, minimizing approval prompts including dangerous tools such as `delete_file`; explicit deny rules and workspace path guards still apply. `/permissions safe` switches back to `ask` and clears persistent rules.

## Checkpoints And Restore

Act-mode agent turns create a workspace checkpoint before tools can edit files. Checkpoints skip Vibe internal state such as `.vibe`, `.git`, `node_modules`, and `dist`, then restore ordinary workspace files and remove files created after the checkpoint.

```bash
node dist/index.js checkpoints list
node dist/index.js checkpoints show <checkpoint-id>
node dist/index.js checkpoints diff latest
node dist/index.js checkpoints restore <checkpoint-id>
node dist/index.js checkpoints restore latest
node dist/index.js undo --preview
node dist/index.js undo
```

The older `rollback <checkpoint-id>` command remains as an alias for restore. `undo` restores the latest checkpoint for the common "revert the last agent edit" flow, and `undo --preview` shows the restore impact first. In the TUI, use `/undo preview`, `/undo`, `/checkpoints`, `/checkpoints show <id>`, `/checkpoints diff latest`, `/checkpoints restore <id>`, or `/checkpoints restore latest`.

## Sandbox

The sandbox is Docker-backed, disabled by default, and fail-closed when enabled. It covers external process launch paths: `run_command`, `run_tests`, custom shell tools, command hooks, and MCP stdio servers. It does not sandbox local TypeScript plugin modules, model provider calls, HTTP tools, or internal git helpers.

```bash
node dist/index.js sandbox status
node dist/index.js sandbox enable
node dist/index.js sandbox verify
node dist/index.js sandbox disable
```

`sandbox enable` turns on Docker sandboxing and switches permissions to `auto-sandbox`. `sandbox verify` runs a container self-test that checks container execution, workspace mounting, workspace write access, network isolation, read-only root filesystem enforcement by attempting a blocked root write, and host API key isolation. When enabled, commands run through `docker run --rm -i --network none` with the workspace mounted at `/workspace`. Containers use a read-only root filesystem with writable tmpfs mounts for `/tmp`, `/root`, and `/home/node`, drop Linux capabilities, use `no-new-privileges`, limit process count with `--pids-limit 256`, and only receive environment variables explicitly configured for the tool or MCP server; host API keys such as `DEEPSEEK_API_KEY` are not passed automatically. If Docker is missing or the daemon is unavailable, sandboxed process execution fails instead of falling back to the host.

## Sessions And Resume

Sessions are append-only metadata plus JSONL transcripts under `.vibe/sessions`. Resume now rebuilds a local continuation state from transcript evidence: reconstructed model messages, pending tool calls, last verification, dropped event diagnostics, and a bounded resume prompt.

```bash
node dist/index.js sessions list
node dist/index.js resume <session-id>
node dist/index.js resume <session-id> --json
node dist/index.js resume <session-id> --continue
```

`resume --continue` creates a follow-up session with parent provenance. Completed sessions are not continued by default; use `--force` only when you intentionally want a new follow-up from a completed transcript.

## TUI Workbench

`astra tui` starts the Astra terminal workbench. In an interactive terminal it uses the Ink fullscreen renderer with an alternate screen, sticky input bar, command autocomplete, recent activity timeline, and platform panels. In pipes, CI, or `VIBE_TUI_LEGACY=1`, it falls back to the readline renderer so scripts and smoke tests stay stable.

```bash
node dist/index.js tui
```

Force the legacy renderer when you want plain line output:

```bash
VIBE_TUI_LEGACY=1 node dist/index.js tui
```

Inside the workbench:

```text
/help
/dashboard
/timeline
/palette
/status
/sessions
/resume <session-id>
/trace [session-id]
/context <task>
/mcp
/plugins
/models
/tasks
/checkpoints
/checkpoints show <id>
/checkpoints diff latest
/checkpoints restore <id>
/checkpoints restore latest
/undo preview
/undo
/agents
/agents profiles
/agents run <task>
/agents run --agents ExploreAgent,ReviewAgent <task>
/agents show <task-id>
/agents compare <task-id>
/agents cancel <task-id>
@ReviewAgent <task>
/sandbox
/sandbox enable
/sandbox verify
/sandbox disable
/permissions
/permissions allow <tool> [pattern]
/permissions deny <tool> [pattern]
/permissions mode ask|accept-edits|auto-sandbox|yolo
/permissions trust
/permissions safe
/permissions clear
/memory
/cost [session-id]
/plan <task>
/act [task]
/exit
```

The fullscreen TUI lives under `src/cli/tui/ink` and reuses the same workbench dependency callbacks as the legacy renderer. The existing framework-free dashboard, command palette, timeline, and capability panel components remain under `src/cli/tui/components` for fallback output and testable plain rendering. Agent turns render structural events as they happen: context usage, prompt profile, tool calls, tool results, model fallback, model usage, verification, and final summaries. `/timeline` shows the bounded message/event history, and `/resume <id>` attaches recovered model messages so the next prompt can continue from that session.

Autocomplete:

```text
/p<Tab>       completes or shows /palette, /permissions, /plugins, /plan
/perm<Tab>    completes /permissions
/agents run --agents S<Tab> completes project and built-in subagent names
```

## Context Inspection

Context selection is budgeted by `context.tokenBudget` and `context.compactWhenOverPercent`. The build report records estimated tokens before and after compaction, category totals, and retain/compact/drop decisions.

```bash
node dist/index.js context "fix auth login"
node dist/index.js context "fix auth login" --json
```

The command is read-only: it builds selected context for the task and does not create a session.

## Prompt, Models, And Cost

Each run records a prompt report with profile, version, section names, and estimated tokens. `fallbackModels` are attempted only when the active model fails before producing text or tool calls.

Cost estimation is local and configuration-driven. Add per-million-token prices under `cost.pricing` in `.vibe/config.yaml`; when pricing is missing, Astra records usage without claiming a cost.

```bash
node dist/index.js models list
node dist/index.js cost <session-id>
node dist/index.js cost <session-id> --json
```

## Memory Scopes

Astra keeps compatibility with `.vibe/VIBE.md` and learned memory JSONL, and adds scoped memory files under `.vibe/memory`:

- project: `.vibe/memory/project.md`
- team: `.vibe/memory/team.md`
- agent: `.vibe/memory/agents/<agent>.md`
- session: `.vibe/memory/sessions/<session-id>.md`

```bash
node dist/index.js memory list
node dist/index.js memory add project "Use pnpm test for verification."
node dist/index.js memory add agent "Review regressions first." --id ReviewAgent
node dist/index.js memory show project
node dist/index.js memory proposals <session-id>
```

Scoped memory is included in the context budget through `MemoryManager.loadContext()`.

## Evals

Yaml evals describe a demo repo, prompt, and verification command. The runner creates a session trace for each task and reports verification status.

```bash
node dist/index.js eval tests/evals/coding-tasks.yaml --limit 1
```
