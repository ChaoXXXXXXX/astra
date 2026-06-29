# Security And Permissions

VibeCoder separates workspace path checks, command classification, permission mode, and user approval.

## Main Source Files

- `src/permission/PathGuard.ts`
- `src/permission/CommandClassifier.ts`
- `src/permission/PermissionGuard.ts`
- `src/permission/ApprovalStore.ts`
- `src/sandbox/DockerSandbox.ts`
- `src/sandbox/SandboxStatus.ts`
- `src/workspace/Workspace.ts`
- `src/cli/commands/doctor.ts`

## Runtime Flow

Path-sensitive tools route file access through `Workspace` and `PathGuard`. Shell execution routes through `CommandClassifier` before `ProcessRunner`. `PermissionGuard` decides whether a tool is automatic, denied, or requires approval.

## Sandbox Enforcement

The Docker sandbox is default-off. When enabled, `ProcessRunner` launches external commands through `docker run` with the workspace mounted at `/workspace`, working directory set inside that mount, and `--network none`. Custom shell tools and command hooks use `ProcessRunner`; MCP stdio servers translate their launch command into Docker argv.

Sandbox-enabled execution fails closed when Docker is missing or the daemon is unavailable. `auto-sandbox` only auto-approves tools marked as sandboxable when `SandboxStatus` is `enforced`; host edits still require approval unless the permission mode is `accept-edits` or `yolo`. In `yolo`, explicit tool-level `deny` policy and persistent deny rules still take precedence, while other ask or dangerous tools run without approval prompts.
