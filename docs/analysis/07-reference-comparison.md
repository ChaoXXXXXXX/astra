# Reference Comparison

VibeCoder documents and evolves Astra as an independent local CLI agent runtime. Competing coding-agent products are useful market context, but they are not product, identity, implementation, or dependency sources for Astra.

## Adapted Ideas

- Source-backed mechanism chapters.
- Append-only session evidence with recovery diagnostics.
- Context management as a budgeted subsystem.
- Permission and sandbox concepts documented separately.
- Tool calls treated as a runtime pipeline.
- Local plugin and MCP tools flow through the same registry and permission path as built-in tools.
- A componentized terminal product workbench that brings chat input, event rendering, dashboard, command palette, timeline, session resume, context, MCP, plugins, models, and cost panels into one interactive surface.
- Local background task records for subagent work, exposed through CLI/TUI task panels.
- Persistent permission rules that feed the same approval path as normal tool execution.
- Scoped memory files for project, team, agent, and session memory, included in context budgeting.

## Deliberate Differences

- VibeCoder remains local CLI-first.
- The TUI is componentized but framework-free; it is not a full Ink/React alternate-screen system with measured virtual scrolling, mouse input, and modal panes.
- No remote session service is included.
- Multi-agent support is local and task-record based; it does not include remote teammates, mailbox messaging, or tmux/iTerm pane backends.
- Permission UI is CLI/TUI rule management; it is not a full scenario-specific approval component tree.
- Memory is local scoped files; it does not include remote sync or semantic memory search.
- Sandbox enforcement is Docker-backed and scoped to external process launch paths, not full runtime isolation.
- No remote plugin marketplace, OAuth, Streamable HTTP MCP transport, legacy SSE, or plugin auto-update is included.
- No source files, prompts, or private behaviors are copied from the reference project.
