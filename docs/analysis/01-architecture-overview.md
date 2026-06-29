# Architecture Overview

VibeCoder is a local CLI coding-agent runtime. The model emits text and tool calls; the runtime builds context, validates tool input, checks permissions, executes tools, records session events, and returns results to the model.

## Main Source Files

- `src/cli/index.ts`
- `src/agent/AgentRunner.ts`
- `src/agent/AgentLoop.ts`
- `src/agent/SystemPromptBuilder.ts`
- `src/context/ContextBuilder.ts`
- `src/model/ModelRouter.ts`
- `src/cost/CostEstimator.ts`
- `src/sandbox/SandboxStatus.ts`
- `src/tools/ToolExecutor.ts`
- `src/session/SessionStore.ts`

## Runtime Flow

1. `src/cli/index.ts` loads config and creates an `AgentRunner`.
2. `AgentRunner` assembles workspace, model routing, tools, hooks, approvals, prompt settings, cost settings, and verification.
3. `AgentLoop` builds context, records a prompt report, streams model events, and records model usage when providers report tokens.
4. Tool calls pass through `ToolExecutor`.
5. Session events are appended through `SessionStore`.
6. Trace and resume commands read the same transcript evidence.

## Prompt, Model, And Cost

Prompt construction is reported through `prompt` session events with profile, version, section names, and estimated tokens. Model fallback is local and deterministic: `ModelRouter` switches to configured fallback models only when a model fails before producing text or tool calls. Cost estimation is configuration-driven through per-million-token pricing in `.vibe/config.yaml`; missing pricing records usage without making a cost claim.

## Current Boundary

This project is CLI-first. It implements Docker-backed sandboxing for configured external process paths, but it does not implement a full TUI, remote control plane, marketplace, or IDE integration.
