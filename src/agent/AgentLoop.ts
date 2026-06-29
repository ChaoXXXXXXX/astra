import type { ContextBuilder } from '../context/ContextBuilder.js';
import { CostEstimator, normalizeUsage, type CostConfig } from '../cost/CostEstimator.js';
import type { ModelAdapter, ModelMessage } from '../model/ModelAdapter.js';
import type { PromptConfig } from '../prompt/PromptProfile.js';
import type { SessionEvent, SessionMode } from '../session/Session.js';
import type { SessionStore } from '../session/SessionStore.js';
import type { ToolExecutor } from '../tools/ToolExecutor.js';
import type { ToolRegistry } from '../tools/ToolRegistry.js';
import type { ToolResult } from '../tools/Tool.js';
import { RepairLoop, type RepairLoopOptions, type VerificationResult } from './RepairLoop.js';
import { SystemPromptBuilder } from './SystemPromptBuilder.js';

export interface AgentLoopInput {
  task: string;
  mode: SessionMode;
  sessionId: string;
  initialMessages?: ModelMessage[];
  resumePrompt?: string;
  onEvent?: (event: SessionEvent) => void | Promise<void>;
  signal?: AbortSignal;
}

export interface AgentLoopOptions {
  maxTokens?: number;
  temperature?: number;
  provider?: string;
  prompt?: PromptConfig;
  cost?: CostConfig;
}

const assistantTextFlushChars = 120;
const assistantTextFlushIntervalMs = 80;

export class AgentLoop {
  constructor(
    readonly model: ModelAdapter,
    readonly contextBuilder: ContextBuilder,
    readonly toolRegistry: ToolRegistry,
    readonly toolExecutor: ToolExecutor,
    readonly sessionStore: SessionStore,
    readonly repairLoop = new RepairLoop(contextBuilder.workspace),
    readonly options: AgentLoopOptions = {},
  ) {}

  async run(input: AgentLoopInput): Promise<SessionEvent[]> {
    const events: SessionEvent[] = [];
    const append = async (event: SessionEvent) => {
      const stored = await this.sessionStore.append(input.sessionId, event);
      events.push(stored);
      await input.onEvent?.(stored);
    };
    let assistantTextBuffer = '';
    let nextAssistantTextFlushAt = Date.now() + assistantTextFlushIntervalMs;
    const flushAssistantText = async () => {
      if (!assistantTextBuffer) return;
      const content = assistantTextBuffer;
      assistantTextBuffer = '';
      nextAssistantTextFlushAt = Date.now() + assistantTextFlushIntervalMs;
      await append({ type: 'assistant_text', content });
    };
    const queueAssistantText = async (text: string) => {
      assistantTextBuffer += text;
      if (
        assistantTextBuffer.length >= assistantTextFlushChars ||
        assistantTextBuffer.includes('\n') ||
        Date.now() >= nextAssistantTextFlushAt
      ) {
        await flushAssistantText();
      }
    };
    const cancel = async () => {
      await flushAssistantText();
      await append({ type: 'cancelled', reason: 'aborted', summary: 'Agent run cancelled.' });
      return events;
    };
    if (input.signal?.aborted) return cancel();
    const context = await this.contextBuilder.build({ task: input.task, mode: input.mode });
    if (input.signal?.aborted) return cancel();
    await append({ type: 'context', summary: context.repoMap, buildReport: context.buildReport });
    const messages: ModelMessage[] = input.initialMessages?.length
      ? [...input.initialMessages, { role: 'user', content: input.resumePrompt ?? input.task }]
      : [{ role: 'user', content: input.task }];
    const prompt = new SystemPromptBuilder().buildWithReport(context, this.options.prompt);
    await append({ type: 'prompt', ...prompt.report });
    const system = prompt.prompt;
    let latestVerification: VerificationResult | undefined;
    let activeModel = this.model.name;
    let activeProvider = this.options.provider;
    for (let turn = 0; turn < 8; turn++) {
      let hadToolCall = false;
      let mutatingToolRan = false;
      const modifiedFiles = new Set<string>();
      let assistantText = '';
      const toolCallsThisTurn: Array<{ id: string; name: string; input: unknown }> = [];
      const toolMessagesThisTurn: ModelMessage[] = [];
      try {
        for await (const event of this.model.streamChat({
          system,
          messages,
          tools: this.toolRegistry.list(),
          maxTokens: this.options.maxTokens ?? 8192,
          temperature: this.options.temperature ?? 0.2,
          signal: input.signal,
        })) {
          if (input.signal?.aborted) return cancel();
          if (event.type === 'text_delta') {
            assistantText += event.text;
            await queueAssistantText(event.text);
          } else if (event.type === 'tool_call') {
            await flushAssistantText();
            hadToolCall = true;
            toolCallsThisTurn.push({ id: event.id, name: event.name, input: event.input });
            await append({ type: 'tool_call', id: event.id, name: event.name, input: event.input });
            const result = await this.toolExecutor.execute(event.name, event.input, {
              workspace: this.contextBuilder.workspace,
              sessionId: input.sessionId,
              signal: input.signal,
            });
            if (input.signal?.aborted) return cancel();
            await append({
              type: 'tool_result',
              id: event.id,
              content: result.content,
              isError: result.isError ?? false,
            });
            if (!result.isError && isMutatingTool(event.name)) {
              mutatingToolRan = true;
              for (const file of extractModifiedFiles(event.name, event.input, result)) modifiedFiles.add(file);
            }
            toolMessagesThisTurn.push({ role: 'tool', toolCallId: event.id, content: result.content });
          } else if (event.type === 'error') {
            await flushAssistantText();
            await append({ type: 'model_error', error: event.error });
          } else if (event.type === 'model_fallback') {
            await flushAssistantText();
            activeModel = event.to;
            await append({
              type: 'model_fallback',
              from: event.from,
              to: event.to,
              reason: event.reason,
            });
          } else if (event.type === 'message_stop') {
            await flushAssistantText();
            if (event.usage) {
              const usage = normalizeUsage(event.usage);
              const cost = this.options.cost
                ? new CostEstimator(this.options.cost).estimate({ provider: activeProvider, model: activeModel, usage })
                : undefined;
              await append({
                type: 'model_usage',
                provider: activeProvider,
                model: activeModel,
                usage,
                ...(cost ? { cost } : {}),
              });
            }
            if (!hadToolCall) {
              const summary = appendVerificationToSummary(
                assistantText.trim() || 'Agent completed; verification was not run.',
                latestVerification,
              );
              await flushAssistantText();
              await append({ type: 'final', summary });
              return events;
            }
          }
        }
      } catch (error) {
        if (input.signal?.aborted || isAbortError(error)) return cancel();
        await flushAssistantText();
        throw error;
      }
      if (hadToolCall) {
        messages.push({ role: 'assistant', content: assistantText, toolCalls: toolCallsThisTurn });
        messages.push(...toolMessagesThisTurn);
        if (input.signal?.aborted) return cancel();
        latestVerification = await this.repairLoop.verifyIfNeeded({
          mode: input.mode,
          mutatingToolRan,
          modifiedFiles: [...modifiedFiles],
          messages,
          appendEvent: append,
        });
        if (latestVerification.status === 'failed' && !latestVerification.canRepair) {
          await append({ type: 'final', summary: `Verification failed.\n\n${latestVerification.summary}` });
          return events;
        }
      } else {
        break;
      }
    }
    if (latestVerification?.status === 'failed') {
      await append({ type: 'final', summary: `Verification failed.\n\n${latestVerification.summary}` });
    } else {
      await append({ type: 'final', summary: 'Agent stopped after maximum tool-calling turns; verification was not run.' });
    }
    return events;
  }
}

export type { RepairLoopOptions };

function isMutatingTool(name: string): boolean {
  return ['write_file', 'edit_file', 'delete_file', 'apply_patch'].includes(name);
}

function extractModifiedFiles(name: string, input: unknown, result: ToolResult): string[] {
  const data = result.data as { files?: unknown } | undefined;
  if (Array.isArray(data?.files)) return data.files.map(String);
  if (typeof input === 'object' && input && 'path' in input) return [String((input as { path: unknown }).path)];
  if (name === 'delete_file' && typeof input === 'object' && input && 'path' in input) {
    return [String((input as { path: unknown }).path)];
  }
  return [];
}

function appendVerificationToSummary(summary: string, verification: VerificationResult | undefined): string {
  if (verification?.status === 'passed') return `${summary}\n\n${verification.summary}`;
  if (verification?.status === 'failed') return `${summary}\n\nVerification failed.\n\n${verification.summary}`;
  return summary;
}

function isAbortError(error: unknown): boolean {
  return Boolean(typeof error === 'object' && error && 'name' in error && String((error as { name?: unknown }).name) === 'AbortError');
}
