import type { PermissionCheck, PermissionLevel, PermissionMode } from './PermissionPolicy.js';
import type { SandboxState } from '../sandbox/SandboxStatus.js';

const editTools = new Set(['write_file', 'edit_file', 'apply_patch', 'create_checkpoint']);

export class PermissionGuard {
  constructor(private readonly options: { mode?: PermissionMode; sandboxStatus?: { state: SandboxState } } = {}) {}

  checkTool(tool: {
    name: string;
    permission: PermissionLevel;
    readOnly: boolean;
    sandboxable?: boolean;
  }): PermissionCheck {
    const mode = this.options.mode ?? 'ask';
    if (tool.permission === 'deny') return { decision: 'deny', reason: 'Tool is denied by policy' };
    if (mode === 'yolo') return { decision: 'allow', reason: 'yolo mode explicitly allowed' };
    if (tool.permission === 'dangerous') return { decision: 'ask', reason: 'Dangerous tool requires approval' };
    if (tool.permission === 'auto' || tool.readOnly) return { decision: 'allow', reason: 'Read-only or auto tool' };
    if (mode === 'accept-edits' && editTools.has(tool.name)) {
      return { decision: 'allow', reason: 'accept-edits allows file modifications' };
    }
    if (mode === 'auto-sandbox') {
      if (tool.sandboxable && this.options.sandboxStatus?.state === 'enforced') {
        return { decision: 'allow', reason: 'auto-sandbox allows enforced sandbox tool use' };
      }
      return { decision: 'ask', reason: 'auto-sandbox requires an enforced sandbox for this tool' };
    }
    return { decision: 'ask', reason: 'Tool requires user approval' };
  }
}
