# Permission Model

Default mode is `ask`: read-only tools are automatic, but writes and shell commands require approval. `accept-edits` allows file edits but still asks for shell commands. `auto-sandbox` allows sandboxable tools only when the Docker sandbox is enabled and enforced; host file edits still require approval.

The guard blocks:

- Paths outside the workspace.
- Symlinks escaping the workspace.
- Secret-like paths such as `.env`, `.env.*`, `.git/**`, and `**/secrets/**`.
- Dangerous commands such as `sudo`, `rm -rf /`, `chmod 777`, `curl | sh`, `ssh`, and `scp`.

The Docker sandbox is disabled by default. When enabled, `run_command`, `run_tests`, custom shell tools, command hooks, and MCP stdio servers run inside the configured image with the workspace mounted at `/workspace` and network disabled. If Docker is unavailable, sandboxed process execution fails closed.
