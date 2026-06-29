import type { AgentContext } from '../context/ContextBuilder.js';
import type { ContextBuilder } from '../context/ContextBuilder.js';
import type { ModelAdapter, ModelMessage } from '../model/ModelAdapter.js';
import type { SessionEvent } from '../session/Session.js';
import type { SessionStore } from '../session/SessionStore.js';
import type { BackgroundTaskStore } from '../tasks/BackgroundTaskStore.js';
import type { ToolDefinition, ToolResult } from '../tools/Tool.js';
import type { ToolExecutor } from '../tools/ToolExecutor.js';
import type { ToolRegistry } from '../tools/ToolRegistry.js';
import { CheckpointManager } from '../workspace/CheckpointManager.js';
import type { Workspace } from '../workspace/Workspace.js';
import { z } from 'zod';
import { SystemPromptBuilder } from './SystemPromptBuilder.js';
import {
  formatSubagentProfileHint,
  loadSubagentRegistry,
  type SubagentName,
  type SubagentProfile,
  type SubagentSpec,
} from './SubagentRegistry.js';
export type { SubagentName };

export interface SubagentResult {
  name: SubagentName;
  summary: string;
  relevantFiles: string[];
  recommendedPlan: string[];
  toolResults: SubagentToolResult[];
  events: SessionEvent[];
}

export interface SubagentToolResult {
  id: string;
  tool: string;
  content: string;
  isError: boolean;
}

export interface SubagentRunnerOptions {
  workspace?: Workspace;
  model?: ModelAdapter;
  contextBuilder?: ContextBuilder;
  toolRegistry?: ToolRegistry;
  toolExecutor?: ToolExecutor;
  sessionStore?: SessionStore;
  taskStore?: BackgroundTaskStore;
  parentSessionId?: string;
  parentTaskId?: string;
  signal?: AbortSignal;
  maxTurns?: number;
  subagentProfiles?: SubagentProfile[];
}

export interface SubagentRunInput {
  task?: string;
  signal?: AbortSignal;
}

const SubagentToolInput = z.object({
  name: z.string().min(1),
  task: z.string(),
});

type SubagentToolInput = z.infer<typeof SubagentToolInput>;

export class SubagentRunner {
  constructor(readonly options: SubagentRunnerOptions = {}) {}

  async run(name: SubagentName, input: SubagentRunInput = {}): Promise<SubagentResult> {
    const spec = (await loadSubagentRegistry(this.options.workspace))[name];
    if (!spec) throw new Error(`Unknown subagent: ${name}`);
    const task = input.task ?? `${name} task`;
    const signal = input.signal ?? this.options.signal;
    const backgroundTask = await this.options.taskStore?.create({
      type: 'agent',
      title: task,
      worker: name,
      parentSessionId: this.options.parentSessionId,
      parentTaskId: this.options.parentTaskId,
    });
    const appendTaskEvent = async (type: string, message?: string, extra: Record<string, unknown> = {}) => {
      if (backgroundTask) await this.options.taskStore?.appendEvent(backgroundTask.id, { type, message, ...extra });
    };
    if (!this.canRunRealLoop()) {
      const fallbackResult = {
        name,
        summary: `${name} completed with structured output.`,
        relevantFiles: [],
        recommendedPlan: [],
        toolResults: [],
        events: [],
      };
      await this.options.taskStore?.complete(backgroundTask!.id, { summary: fallbackResult.summary });
      return fallbackResult;
    }

    const events: SessionEvent[] = [];
    const append = async (event: SessionEvent) => {
      if (this.options.sessionStore && this.options.parentSessionId) {
        events.push(await this.options.sessionStore.append(this.options.parentSessionId, event));
      } else {
        events.push(event);
      }
    };
    const cancelledResult = async (): Promise<SubagentResult> => {
      await append({ type: 'subagent_cancelled', name, task });
      await appendTaskEvent('subagent_cancelled', task);
      if (backgroundTask) await this.options.taskStore?.cancel(backgroundTask.id, { summary: `${name} cancelled` });
      return {
        name,
        summary: `${name} cancelled.`,
        relevantFiles: [],
        recommendedPlan: [],
        toolResults: [],
        events,
      };
    };

    await append({ type: 'subagent_start', name, task, mode: spec.mode });
    if (signal?.aborted) return cancelledResult();
    await appendTaskEvent('subagent_start', task, { mode: spec.mode });
    if (spec.allowMutatingTools) {
      const checkpoint = await new CheckpointManager(this.options.workspace!).createWorkspace(`before ${name} subagent: ${task}`, this.options.parentSessionId);
      await append({
        type: 'checkpoint_created',
        checkpointId: checkpoint.id,
        scope: checkpoint.scope,
        reason: checkpoint.reason,
        fileCount: checkpoint.files.length,
      });
      await appendTaskEvent('checkpoint_created', checkpoint.id, { checkpointId: checkpoint.id, fileCount: checkpoint.files.length });
    }
    const context = await this.options.contextBuilder!.build({ task: `${name}: ${task}`, mode: spec.mode });
    if (signal?.aborted) return cancelledResult();
    await append({
      type: 'subagent_context',
      name,
      summary: context.repoMap,
      files: context.files.slice(0, 20),
    });

    const system = buildSubagentSystem(name, spec, context);
    const messages: ModelMessage[] = [{ role: 'user', content: task }];
    const tools = allowedTools(this.options.toolRegistry!.list(), spec);
    const toolResults: SubagentToolResult[] = [];
    const relevantFiles = new Set<string>();
    const textChunks: string[] = [];

    for (let turn = 0; turn < (this.options.maxTurns ?? 4); turn++) {
      let hadToolCall = false;
      let assistantText = '';
      const toolCallsThisTurn: Array<{ id: string; name: string; input: unknown }> = [];
      const toolMessagesThisTurn: ModelMessage[] = [];

      for await (const event of this.options.model!.streamChat({
        system,
        messages,
        tools,
        maxTokens: 4096,
        temperature: 0.2,
        signal,
      })) {
        if (signal?.aborted) return cancelledResult();
        if (event.type === 'text_delta') {
          assistantText += event.text;
          textChunks.push(event.text);
          await append({ type: 'subagent_text', name, content: event.text });
        } else if (event.type === 'tool_call') {
          hadToolCall = true;
          toolCallsThisTurn.push({ id: event.id, name: event.name, input: event.input });
          await append({ type: 'subagent_tool_call', name, id: event.id, tool: event.name, input: event.input });
          await appendTaskEvent('tool_call', event.name, { id: event.id, input: event.input });
          const result = await this.executeTool(name, spec, event.name, event.input, signal);
          if (signal?.aborted) return cancelledResult();
          toolResults.push({ id: event.id, tool: event.name, content: result.content, isError: result.isError ?? false });
          for (const file of extractRelevantFiles(event.input, result)) relevantFiles.add(file);
          await append({
            type: 'subagent_tool_result',
            name,
            id: event.id,
            tool: event.name,
            content: result.content,
            isError: result.isError ?? false,
          });
          await appendTaskEvent('tool_result', result.content, { id: event.id, tool: event.name, isError: result.isError ?? false });
          toolMessagesThisTurn.push({ role: 'tool', toolCallId: event.id, content: result.content });
        } else if (event.type === 'error') {
          await append({ type: 'subagent_error', name, error: event.error });
          await appendTaskEvent('error', String(event.error));
        }
      }

      if (!hadToolCall) break;
      messages.push({ role: 'assistant', content: assistantText, toolCalls: toolCallsThisTurn });
      messages.push(...toolMessagesThisTurn);
    }

    const summary = textChunks.join('').trim() || `${name} finished without text output.`;
    for (const file of extractFilesFromText(summary)) relevantFiles.add(file);
    const result = {
      name,
      summary,
      relevantFiles: [...relevantFiles],
      recommendedPlan: extractPlan(summary),
      toolResults,
      events,
    };
    await append({
      type: 'subagent_result',
      name,
      summary: result.summary,
      relevantFiles: result.relevantFiles,
      recommendedPlan: result.recommendedPlan,
    });
    await this.options.taskStore?.complete(backgroundTask!.id, { summary: result.summary });
    return { ...result, events };
  }

  private canRunRealLoop(): boolean {
    return Boolean(
      this.options.workspace &&
        this.options.model &&
        this.options.contextBuilder &&
        this.options.toolRegistry &&
        this.options.toolExecutor,
    );
  }

  private async executeTool(
    name: SubagentName,
    spec: SubagentSpec,
    toolName: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    if (!isToolAllowed(toolName, this.options.toolRegistry!.get(toolName), spec)) {
      return { isError: true, content: `Tool ${toolName} is not allowed for ${name}` };
    }
    return this.options.toolExecutor!.execute(toolName, input, {
      workspace: this.options.workspace!,
      sessionId: this.options.parentSessionId,
      signal,
    });
  }
}

export function createSubagentTool(options: SubagentRunnerOptions): ToolDefinition<SubagentToolInput, SubagentResult> {
  const profileHint = options.subagentProfiles?.length ? ` Available subagents: ${formatSubagentProfileHint(options.subagentProfiles)}` : '';
  return {
    name: 'run_subagent',
    description: `Delegate a focused task to an internal subagent that shares the same permission and tool runtime.${profileHint}`,
    inputSchema: SubagentToolInput,
    permission: 'auto',
    readOnly: false,
    async execute(input, ctx) {
      const result = await new SubagentRunner({
        ...options,
        workspace: ctx.workspace,
        parentSessionId: ctx.sessionId,
      }).run(input.name, { task: input.task });
      return {
        content: renderSubagentResult(result),
        data: result,
      };
    },
  };
}

function buildSubagentSystem(name: SubagentName, spec: SubagentSpec, context: AgentContext): string {
  return [
    new SystemPromptBuilder().build(context),
    '',
    '## Subagent',
    `Name: ${name}`,
    `Mode: ${spec.mode}`,
    spec.instruction,
    'Return a concise summary, relevant files, and recommended next steps.',
  ].join('\n');
}

function allowedTools(tools: ToolDefinition[], spec: SubagentSpec): ToolDefinition[] {
  return tools.filter((tool) => isToolAllowed(tool.name, tool, spec));
}

function isToolAllowed(name: string, tool: ToolDefinition, spec: SubagentSpec): boolean {
  if (name === 'run_subagent') return false;
  if (spec.allowMutatingTools) return true;
  return tool.readOnly || (spec.extraAllowedTools ?? []).includes(name);
}

function renderSubagentResult(result: SubagentResult): string {
  return [
    `${result.name} completed.`,
    '',
    result.summary,
    '',
    result.relevantFiles.length ? `Relevant files: ${result.relevantFiles.join(', ')}` : undefined,
    result.recommendedPlan.length ? `Recommended plan:\n${result.recommendedPlan.map((item) => `- ${item}`).join('\n')}` : undefined,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function extractRelevantFiles(input: unknown, result: ToolResult): string[] {
  const files = new Set<string>();
  if (typeof input === 'object' && input && 'path' in input) files.add(String((input as { path: unknown }).path));
  const data = result.data as { path?: unknown; files?: unknown } | string[] | undefined;
  if (Array.isArray(data)) {
    for (const item of data) addFileFromLine(files, String(item));
  } else if (data && typeof data === 'object') {
    if (typeof data.path === 'string') files.add(data.path);
    if (Array.isArray(data.files)) for (const file of data.files) files.add(String(file));
  }
  for (const file of extractFilesFromText(result.content)) files.add(file);
  return [...files];
}

function extractFilesFromText(text: string): string[] {
  const files = new Set<string>();
  for (const line of text.split('\n')) addFileFromLine(files, line);
  return [...files];
}

function addFileFromLine(files: Set<string>, line: string): void {
  const match = line.match(/\b([A-Za-z0-9_./-]+\.(?:ts|tsx|js|jsx|java|py|go|rs|md|json|yaml|yml|txt))(?::\d+)?\b/);
  if (match) files.add(match[1].replace(/^\.\//, ''));
}

function extractPlan(summary: string): string[] {
  return summary
    .split('\n')
    .map((line) => line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/)?.[1]?.trim())
    .filter((line): line is string => Boolean(line))
    .slice(0, 12);
}
