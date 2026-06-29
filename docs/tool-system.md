# Tool System

Tools implement `ToolDefinition` with a zod input schema, permission level, read-only flag, and async executor. Built-in tools cover repository search, file reads, file edits, shell commands, tests, git status/diff/commit, checkpointing, rollback, and user questions.

Custom tools are loaded into the same registry:

- Local TS tools: project-local executable tool modules.
- Shell tools: `.vibe/tools.yaml`.
- HTTP tools: `.vibe/tools/http-tools.json`.
- OpenAPI import: operation metadata maps to tool definitions.
- MCP tools: `.vibe/mcp.json` stdio servers are discovered and mapped to prefixed tool names.
- Plugin tools: enabled `.vibe/plugins/<name>/plugin.json` manifests can contribute local tools and MCP servers.

## Local Tools

Local tools are declared in `.vibe/tools.yaml` with `type: local`. The module path must stay inside the workspace and can point at ESM JavaScript or TypeScript. The exported function receives `(input, ctx)` and may return a plain string or a `ToolResult`-like object.

```yaml
tools:
  - type: local
    name: uppercase_local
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

## HTTP And OpenAPI Tools

HTTP tools live in `.vibe/tools/http-tools.json`. `vibe tools import-openapi <file-or-url>` creates or updates that file from an OpenAPI 3 document. `GET`, `HEAD`, and `OPTIONS` operations are imported as read-only `auto` tools; mutating methods default to `ask`.

Path templates such as `/users/{id}` are rendered from tool input. Remaining scalar input values are appended as query parameters.

```bash
vibe tools import-openapi ./openapi.yaml
vibe tools test getUser '{"id":"123"}'
```

## MCP Tools

MCP stdio servers are configured in `.vibe/mcp.json`. Each remote MCP tool is registered as `<toolPrefix>_<remoteToolName>`, where `toolPrefix` defaults to `mcp_<serverName>`.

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
vibe mcp list
vibe mcp tools echo
vibe mcp test echo echo '{"text":"hello"}'
```

MCP tools use the same `ToolExecutor` path as built-ins, so permission checks, hooks, approvals, and trace events still apply. This version supports local stdio only.

## Local Plugins

Plugins are local directories installed under `.vibe/plugins/<name>`. A plugin manifest can contribute tools, skills, and MCP servers:

```json
{
  "name": "example-plugin",
  "version": "0.1.0",
  "enabled": true,
  "tools": [
    {
      "type": "local",
      "name": "example_uppercase",
      "module": "tools/uppercase.ts",
      "permission": "auto",
      "readOnly": true,
      "inputSchema": {
        "type": "object",
        "properties": { "text": { "type": "string" } },
        "required": ["text"]
      }
    }
  ],
  "skills": ["skills/echo/SKILL.md"],
  "mcpServers": {
    "plugin_echo": {
      "enabled": true,
      "command": "node",
      "args": ["mcp/echo-server.mjs"],
      "permission": "ask"
    }
  }
}
```

```bash
vibe plugins install-local ./example-plugin
vibe plugins list
vibe plugins disable example-plugin
vibe plugins enable example-plugin
```
