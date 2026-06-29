import { ZodError } from 'zod';
import type { ApprovalPrompt } from '../cli/ui/approvalPrompt.js';
import type { HookEvent, HookResult } from '../hooks/HookEvents.js';
import type { HookRunner } from '../hooks/HookRunner.js';
import type { PermissionGuard } from '../permission/PermissionGuard.js';
import { ApprovalStore } from '../permission/ApprovalStore.js';
import type { SessionEvent } from '../session/Session.js';
import { ToolError } from '../utils/errors.js';
import type { ToolContext, ToolResult } from './Tool.js';
import type { ToolRegistry } from './ToolRegistry.js';

export class ToolExecutor {
  constructor(
    readonly registry: ToolRegistry,
    readonly options: {
      permissionGuard?: PermissionGuard;
      approvalPrompt?: ApprovalPrompt;
      approvalStore?: ApprovalStore;
      hookRunner?: HookRunner;
      hookEventSink?: (event: SessionEvent) => Promise<void> | void;
    } = {},
  ) {}

  async execute(name: string, input: unknown, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.registry.get(name);
    let effectiveInput = input;
    try {
      if (ctx.signal?.aborted) return { isError: true, content: `Tool aborted: ${name}` };
      const preTool = await this.runHook('PreToolUse', {
        sessionId: ctx.sessionId,
        tool: name,
        toolInput: effectiveInput,
        cwd: ctx.workspace.root,
      });
      if (preTool.decision === 'deny') return { isError: true, content: preTool.message ?? `Tool denied by hook: ${name}` };
      if (preTool.decision === 'modify_input' && preTool.toolInput !== undefined) {
        effectiveInput = preTool.toolInput;
      }

      const preCommand = await this.runPreCommandHook(name, effectiveInput, ctx);
      if (preCommand?.decision === 'deny') {
        return { isError: true, content: preCommand.message ?? `Command denied by hook: ${extractCommand(effectiveInput)}` };
      }
      if (preCommand?.decision === 'modify_input' && preCommand.toolInput !== undefined) {
        effectiveInput = preCommand.toolInput;
      }

      const patchHook = await this.runPatchHook(name, effectiveInput, ctx, 'PrePatchApply');
      if (patchHook?.decision === 'deny') {
        return { isError: true, content: patchHook.message ?? 'Patch denied by hook' };
      }
      if (patchHook?.decision === 'modify_input' && patchHook.toolInput !== undefined) {
        effectiveInput = patchHook.toolInput;
      }

      const permission = await this.checkPermission(tool, effectiveInput);
      if (!permission.allowed) return { isError: true, content: permission.reason };
      const parsed = tool.inputSchema.parse(effectiveInput);
      const result = await withTimeout(tool.execute(parsed, ctx), tool.timeoutMs ?? 30000, name, ctx.signal);
      if (ctx.signal?.aborted) return { isError: true, content: `Tool aborted: ${name}` };
      await this.runHook('PostToolUse', {
        sessionId: ctx.sessionId,
        tool: name,
        toolInput: effectiveInput,
        result,
        cwd: ctx.workspace.root,
      });
      await this.runPostCommandHook(name, effectiveInput, result, ctx);
      await this.runPatchHook(name, effectiveInput, ctx, 'PostPatchApply', result);
      await this.runEditHook(name, effectiveInput, result, ctx);
      return result;
    } catch (error) {
      if (error instanceof ZodError) {
        return { isError: true, content: `Invalid tool input for ${name}: ${error.message}` };
      }
      if (error instanceof ToolError) {
        return { isError: true, content: error.message };
      }
      if (error instanceof Error) {
        return { isError: true, content: error.message };
      }
      return { isError: true, content: String(error) };
    }
  }

  private async runPreCommandHook(name: string, input: unknown, ctx: ToolContext): Promise<HookResult | undefined> {
    const command = extractCommand(input);
    if (!isCommandTool(name) || !command) return undefined;
    return this.runHook('PreCommand', {
      sessionId: ctx.sessionId,
      tool: name,
      command,
      toolInput: input,
      cwd: ctx.workspace.root,
    });
  }

  private async runPostCommandHook(name: string, input: unknown, result: ToolResult, ctx: ToolContext): Promise<void> {
    const command = extractCommand(input);
    if (!isCommandTool(name) || !command) return;
    await this.runHook('PostCommand', {
      sessionId: ctx.sessionId,
      tool: name,
      command,
      toolInput: input,
      result,
      cwd: ctx.workspace.root,
    });
  }

  private async runPatchHook(
    name: string,
    input: unknown,
    ctx: ToolContext,
    event: Extract<HookEvent, 'PrePatchApply' | 'PostPatchApply'>,
    result?: ToolResult,
  ): Promise<HookResult | undefined> {
    if (name !== 'apply_patch') return undefined;
    return this.runHook(event, {
      sessionId: ctx.sessionId,
      tool: name,
      toolInput: input,
      patch: typeof input === 'object' && input && 'patch' in input ? String((input as { patch: unknown }).patch) : '',
      result,
      cwd: ctx.workspace.root,
    });
  }

  private async runEditHook(name: string, input: unknown, result: ToolResult, ctx: ToolContext): Promise<void> {
    if (result.isError || !['write_file', 'edit_file', 'delete_file'].includes(name)) return;
    await this.runHook('PostEdit', {
      sessionId: ctx.sessionId,
      tool: name,
      toolInput: input,
      file: extractAffectedFiles(input)?.[0],
      result,
      cwd: ctx.workspace.root,
    });
  }

  private async runHook(event: HookEvent, payload: Record<string, unknown>): Promise<HookResult> {
    const result = this.options.hookRunner ? await this.options.hookRunner.run(event, payload) : { decision: 'allow' as const };
    if (result.matched) {
      await this.options.hookEventSink?.({
        type: 'hook_event',
        event,
        decision: result.decision,
        message: result.message,
      });
    }
    return result;
  }

  private async checkPermission(
    tool: ReturnType<ToolRegistry['get']>,
    input: unknown,
  ): Promise<{ allowed: true } | { allowed: false; reason: string }> {
    if (!this.options.permissionGuard) return { allowed: true };
    const stored = this.options.approvalStore?.find(tool.name, input);
    if (stored?.decision === 'allow') return { allowed: true };
    if (stored?.decision === 'deny') return { allowed: false, reason: stored.reason ?? `Tool denied by stored approval: ${tool.name}` };
    const decision = this.options.permissionGuard.checkTool(tool);
    if (decision.decision === 'allow') return { allowed: true };
    if (decision.decision === 'deny') return { allowed: false, reason: decision.reason };
    if (!this.options.approvalPrompt) {
      return { allowed: false, reason: `Tool ${tool.name} requires approval` };
    }
    const approval = await this.options.approvalPrompt({
      tool: tool.name,
      reason: extractReason(input),
      affectedFiles: extractAffectedFiles(input),
      diff: typeof input === 'object' && input && 'patch' in input ? String((input as { patch: unknown }).patch) : undefined,
    });
    if (approval.type === 'deny') return { allowed: false, reason: `User denied tool ${tool.name}` };
    if (approval.type === 'allow_always') {
      this.options.approvalStore?.add({ tool: tool.name, pattern: '*', decision: 'allow' });
    }
    return { allowed: true };
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, name: string, signal?: AbortSignal): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  let abortHandler: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new ToolError(`Tool timed out: ${name}`)), timeoutMs);
      }),
      new Promise<never>((_, reject) => {
        if (!signal) return;
        if (signal.aborted) {
          reject(new ToolError(`Tool aborted: ${name}`));
          return;
        }
        abortHandler = () => reject(new ToolError(`Tool aborted: ${name}`));
        signal.addEventListener('abort', abortHandler, { once: true });
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
  }
}

function extractReason(input: unknown): string | undefined {
  if (typeof input === 'object' && input && 'reason' in input) return String((input as { reason: unknown }).reason);
  return undefined;
}

function extractAffectedFiles(input: unknown): string[] | undefined {
  if (typeof input !== 'object' || !input) return undefined;
  if ('path' in input) return [String((input as { path: unknown }).path)];
  if ('files' in input && Array.isArray((input as { files: unknown }).files)) {
    return (input as { files: unknown[] }).files.map(String);
  }
  return undefined;
}

function extractCommand(input: unknown): string | undefined {
  if (typeof input === 'object' && input && 'command' in input) return String((input as { command: unknown }).command);
  return undefined;
}

function isCommandTool(name: string): boolean {
  return ['run_command', 'run_tests', 'git_commit'].includes(name);
}
