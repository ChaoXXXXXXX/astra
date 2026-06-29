# Architecture

VibeCoder is a local CLI agent runtime. The model never directly touches the filesystem or shell. It emits text and tool calls; the runtime validates inputs, checks permissions, executes tools, records trace events, and returns results to the model.

Core loop:

1. Build bounded repository context.
2. Stream a model turn.
3. Execute requested tools through the registry.
4. Check permissions before writes or commands.
5. Apply patches through checkpointed unified diff.
6. Run verification and repair when enabled.
7. Persist session JSONL and trace output.

External process execution is centralized through `ProcessRunner` and MCP stdio launch handling. With `sandbox.enabled: true`, sandboxable command paths run through Docker with the workspace mounted at `/workspace`; if Docker is unavailable, those executions fail closed rather than running on the host.
