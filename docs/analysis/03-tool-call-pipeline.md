# Tool Call Pipeline

Tools implement a shared `ToolDefinition` and run through one execution path.

## Main Source Files

- `src/tools/Tool.ts`
- `src/tools/ToolRegistry.ts`
- `src/tools/ToolExecutor.ts`
- `src/tools/builtin/index.ts`
- `src/tools/custom/index.ts`

## Runtime Flow

1. The model emits a tool call.
2. `AgentLoop` records `tool_call`.
3. `ToolExecutor` runs pre-tool hooks.
4. Permissions are checked.
5. Zod validates input.
6. The tool executes with a timeout.
7. Post hooks run.
8. `AgentLoop` records `tool_result`.

## Current Boundary

The lightweight pass keeps execution sequential. Parallel scheduling and broader execution records are later extensions.
