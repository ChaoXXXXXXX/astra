import { ContextBuilder } from '../context/ContextBuilder.js';
import type { VibeConfig } from '../config/ConfigSchema.js';
import type { ApprovalPrompt } from '../cli/ui/approvalPrompt.js';
import type { HookEvent, HookResult } from '../hooks/HookEvents.js';
import type { HookRunner } from '../hooks/HookRunner.js';
import { MemoryManager } from '../memory/MemoryManager.js';
import type { ModelAdapter } from '../model/ModelAdapter.js';
import type { ModelMessage } from '../model/ModelAdapter.js';
import { MockAdapter } from '../model/MockAdapter.js';
import { ApprovalStore } from '../permission/ApprovalStore.js';
import type { PermissionGuard } from '../permission/PermissionGuard.js';
import type { SessionEvent, SessionMode } from '../session/Session.js';
import { SessionStore } from '../session/SessionStore.js';
import { BackgroundTaskStore } from '../tasks/BackgroundTaskStore.js';
import { createBuiltinToolRegistry } from '../tools/builtin/index.js';
import { loadCustomTools } from '../tools/custom/index.js';
import { ToolExecutor } from '../tools/ToolExecutor.js';
import type { Workspace } from '../workspace/Workspace.js';
import { CheckpointManager } from '../workspace/CheckpointManager.js';
import { AgentLoop } from './AgentLoop.js';
import { RepairLoop, type RepairLoopOptions } from './RepairLoop.js';
import { loadSubagentProfiles } from './SubagentRegistry.js';
import { createSubagentTool } from './SubagentRunner.js';
import { createSubagentTeamTool } from './SubagentTeamRunner.js';

export interface AgentRunnerResult {
  sessionId: string;
  summary: string;
  events: SessionEvent[];
}

export class AgentRunner {
  constructor(
    readonly options: {
      workspace: Workspace;
      model?: ModelAdapter;
      permissionGuard?: PermissionGuard;
      approvalPrompt?: ApprovalPrompt;
      approvalStore?: ApprovalStore;
      verification?: RepairLoopOptions;
      hookRunner?: HookRunner;
      context?: VibeConfig['context'];
      prompt?: VibeConfig['prompt'];
      cost?: VibeConfig['cost'];
      modelRuntime?: Pick<VibeConfig['model'], 'maxTokens' | 'temperature' | 'provider'>;
    },
  ) {}

  async run(input: {
    task: string;
    mode: SessionMode;
    sessionId?: string;
    initialMessages?: ModelMessage[];
    resumePrompt?: string;
    onEvent?: (event: SessionEvent) => void | Promise<void>;
    signal?: AbortSignal;
  }): Promise<AgentRunnerResult> {
    const model = this.options.model ?? new MockAdapter();
    const sessionStore = new SessionStore(this.options.workspace.root);
    const session = input.sessionId
      ? await sessionStore.load(input.sessionId)
      : await sessionStore.create({ task: input.task, mode: input.mode, model: model.name });
    const appendHookEvent = async (event: SessionEvent) => {
      await sessionStore.append(session.id, event);
    };
    const appendRunnerEvent = async (event: SessionEvent) => {
      const stored = await sessionStore.append(session.id, event);
      await input.onEvent?.(stored);
      return stored;
    };
    if (!input.sessionId) {
      await this.runHook('SessionStart', {
        sessionId: session.id,
        task: input.task,
        mode: input.mode,
        model: model.name,
        cwd: this.options.workspace.root,
      }, appendHookEvent);
    }
    await sessionStore.append(session.id, { type: 'user', content: input.task });
    if (shouldCreateTurnCheckpoint(input.mode)) {
      const checkpoint = await new CheckpointManager(this.options.workspace).createWorkspace(`before ${input.mode} agent turn: ${input.task}`, session.id);
      await appendRunnerEvent({
        type: 'checkpoint_created',
        checkpointId: checkpoint.id,
        scope: checkpoint.scope,
        reason: checkpoint.reason,
        fileCount: checkpoint.files.length,
      });
    }
    const registry = createBuiltinToolRegistry(this.options.workspace);
    await loadCustomTools(this.options.workspace, registry);
    const contextBuilder = new ContextBuilder(this.options.workspace, {
      hookRunner: this.options.hookRunner,
      contextConfig: this.options.context,
    });
    const subagentProfiles = await loadSubagentProfiles(this.options.workspace);
    const toolExecutor = new ToolExecutor(registry, {
      permissionGuard: this.options.permissionGuard,
      approvalPrompt: this.options.approvalPrompt,
      approvalStore: this.options.approvalStore ?? new ApprovalStore(),
      hookRunner: this.options.hookRunner,
      hookEventSink: appendHookEvent,
    });
    registry.register(
      createSubagentTool({
        workspace: this.options.workspace,
        model,
        contextBuilder,
        toolRegistry: registry,
        toolExecutor,
        sessionStore,
        taskStore: new BackgroundTaskStore(this.options.workspace.root),
        subagentProfiles,
      }),
    );
    registry.register(
      createSubagentTeamTool({
        workspace: this.options.workspace,
        model,
        contextBuilder,
        toolRegistry: registry,
        toolExecutor,
        sessionStore,
        taskStore: new BackgroundTaskStore(this.options.workspace.root),
        subagentProfiles,
      }),
    );
    const loop = new AgentLoop(
      model,
      contextBuilder,
      registry,
      toolExecutor,
      sessionStore,
      new RepairLoop(this.options.workspace, this.options.verification),
      {
        maxTokens: this.options.modelRuntime?.maxTokens,
        temperature: this.options.modelRuntime?.temperature,
        provider: this.options.modelRuntime?.provider,
        prompt: this.options.prompt,
        cost: this.options.cost,
      },
    );
    await loop.run({
      task: input.task,
      mode: input.mode,
      sessionId: session.id,
      initialMessages: input.initialMessages,
      resumePrompt: input.resumePrompt,
      onEvent: input.onEvent,
      signal: input.signal,
    });
    const loadedAfterRun = await sessionStore.load(session.id);
    const proposals = await new MemoryManager(this.options.workspace.root).proposeFromSession(loadedAfterRun);
    if (proposals.length > 0) {
      const memoryHook = await this.runHook('MemoryProposal', {
        sessionId: session.id,
        proposals,
        cwd: this.options.workspace.root,
      }, appendHookEvent);
      if (memoryHook.decision !== 'deny') {
        await sessionStore.append(session.id, {
          type: 'memory_proposal',
          proposals: memoryHook.decision === 'modify_input' && Array.isArray(memoryHook.toolInput) ? memoryHook.toolInput : proposals,
          askBeforeWriting: true,
        });
      }
    }
    await this.runHook('SessionEnd', {
      sessionId: session.id,
      task: input.task,
      mode: input.mode,
      cwd: this.options.workspace.root,
    }, appendHookEvent);
    const loaded = await sessionStore.load(session.id);
    const finalEvent = [...loaded.events].reverse().find((event: SessionEvent) => event.type === 'final');
    const cancelledEvent = [...loaded.events].reverse().find((event: SessionEvent) => event.type === 'cancelled');
    const summary = String(finalEvent?.summary ?? cancelledEvent?.summary ?? 'Agent finished');
    return { sessionId: session.id, summary, events: loaded.events };
  }

  private async runHook(
    event: HookEvent,
    payload: Record<string, unknown>,
    appendHookEvent: (event: SessionEvent) => Promise<void>,
  ): Promise<HookResult> {
    if (!this.options.hookRunner) return { decision: 'allow' };
    const result = await this.options.hookRunner.run(event, payload);
    if (result.matched) {
      await appendHookEvent({
        type: 'hook_event',
        event,
        decision: result.decision,
        message: result.message,
      });
    }
    return result;
  }
}

function shouldCreateTurnCheckpoint(mode: SessionMode): boolean {
  return mode !== 'plan';
}
