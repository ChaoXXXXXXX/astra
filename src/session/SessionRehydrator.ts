import type { ContextUsageReport } from '../context/ContextUsage.js';
import type { ModelMessage } from '../model/ModelAdapter.js';
import type { SessionEvent, SessionRecord } from './Session.js';

export type ResumePoint = 'complete' | 'after_tool_result' | 'pending_tool_call' | 'after_context' | 'after_user' | 'unknown';

export interface PendingToolCall {
  id: string;
  name?: string;
  input?: unknown;
  eventIndex: number;
}

export interface DroppedEventSample {
  eventIndex: number;
  type: string;
  reason: string;
}

export interface DroppedEvents {
  count: number;
  samples: DroppedEventSample[];
}

export interface RehydratedSessionState {
  sessionId: string;
  continuable: boolean;
  resumePoint: ResumePoint;
  messages: ModelMessage[];
  pendingToolCalls: PendingToolCall[];
  lastContextSummary?: string;
  lastContextUsage?: ContextUsageReport;
  lastVerification?: { status?: string; command?: string; summary?: string };
  lastFinalSummary?: string;
  droppedEvents: DroppedEvents;
  resumePrompt: string;
}

export interface RehydrateOptions {
  forceCompleted?: boolean;
  maxPromptChars?: number;
  maxDroppedSamples?: number;
}

export function rehydrateSession(session: SessionRecord, options: RehydrateOptions = {}): RehydratedSessionState {
  const messages: ModelMessage[] = [];
  const toolCalls = new Map<string, PendingToolCall>();
  const completedToolCalls = new Set<string>();
  const droppedSamples: DroppedEventSample[] = [];
  const maxDroppedSamples = options.maxDroppedSamples ?? 5;
  let droppedCount = 0;
  let assistantBuffer = '';
  let lastContextSummary: string | undefined;
  let lastContextUsage: ContextUsageReport | undefined;
  let lastVerification: RehydratedSessionState['lastVerification'];
  let lastFinalSummary: string | undefined;
  let lastMessageEvent: ResumePoint = 'unknown';
  let sawUser = false;

  const flushAssistant = () => {
    if (!assistantBuffer.trim()) return;
    messages.push({ role: 'assistant', content: assistantBuffer });
    assistantBuffer = '';
  };

  const drop = (event: SessionEvent, eventIndex: number, reason: string) => {
    droppedCount += 1;
    if (droppedSamples.length < maxDroppedSamples) {
      droppedSamples.push({ eventIndex, type: event.type, reason });
    }
  };

  session.events.forEach((event, index) => {
    const eventIndex = index + 1;
    switch (event.type) {
      case 'session_start':
        return;
      case 'user':
        flushAssistant();
        sawUser = true;
        messages.push({ role: 'user', content: stringField(event.content) });
        lastMessageEvent = 'after_user';
        return;
      case 'assistant_text':
        assistantBuffer += stringField(event.content);
        return;
      case 'tool_call': {
        const id = typeof event.id === 'string' ? event.id : `tool_call_${eventIndex}`;
        const name = typeof event.name === 'string' ? event.name : undefined;
        const pending: PendingToolCall = { id, name, input: event.input, eventIndex };
        toolCalls.set(id, pending);
        messages.push({
          role: 'assistant',
          content: assistantBuffer,
          toolCalls: [{ id, name: name ?? 'unknown', input: event.input }],
        });
        assistantBuffer = '';
        lastMessageEvent = 'pending_tool_call';
        return;
      }
      case 'tool_result': {
        flushAssistant();
        const id = typeof event.id === 'string' ? event.id : undefined;
        if (!id || !toolCalls.has(id)) {
          drop(event, eventIndex, 'tool_result does not match a previous tool_call');
          lastMessageEvent = 'after_tool_result';
          return;
        }
        completedToolCalls.add(id);
        messages.push({ role: 'tool', toolCallId: id, content: stringField(event.content) });
        lastMessageEvent = 'after_tool_result';
        return;
      }
      case 'context':
        lastContextSummary = stringField(event.summary);
        lastContextUsage = contextUsageFromEvent(event) ?? lastContextUsage;
        if (lastMessageEvent === 'unknown') lastMessageEvent = 'after_context';
        return;
      case 'verification':
        lastVerification = {
          status: typeof event.status === 'string' ? event.status : undefined,
          command: typeof event.command === 'string' ? event.command : undefined,
          summary: typeof event.summary === 'string' ? event.summary : undefined,
        };
        return;
      case 'prompt':
      case 'model_usage':
      case 'model_fallback':
        return;
      case 'final':
        flushAssistant();
        lastFinalSummary = typeof event.summary === 'string' ? event.summary : undefined;
        lastMessageEvent = 'complete';
        return;
      default:
        drop(event, eventIndex, `${event.type} is not a model message`);
    }
  });
  flushAssistant();

  const pendingToolCalls = [...toolCalls.values()].filter((call) => !completedToolCalls.has(call.id));
  const resumePoint = classifyResumePoint({ lastMessageEvent, pendingToolCalls, lastFinalSummary });
  const continuable = Boolean(sawUser && (options.forceCompleted || resumePoint !== 'complete'));
  const stateWithoutPrompt = {
    sessionId: session.id,
    continuable,
    resumePoint,
    messages,
    pendingToolCalls,
    lastContextSummary,
    lastContextUsage,
    lastVerification,
    lastFinalSummary,
    droppedEvents: { count: droppedCount, samples: droppedSamples },
  };
  return {
    ...stateWithoutPrompt,
    resumePrompt: buildResumePrompt(session, stateWithoutPrompt, options.maxPromptChars ?? 4000),
  };
}

function classifyResumePoint(input: {
  lastMessageEvent: ResumePoint;
  pendingToolCalls: PendingToolCall[];
  lastFinalSummary?: string;
}): ResumePoint {
  if (input.lastFinalSummary) return 'complete';
  if (input.pendingToolCalls.length > 0) return 'pending_tool_call';
  return input.lastMessageEvent;
}

function buildResumePrompt(
  session: SessionRecord,
  state: Omit<RehydratedSessionState, 'resumePrompt'>,
  maxChars: number,
): string {
  const pending = state.pendingToolCalls.length
    ? state.pendingToolCalls
        .map((call) => `- ${call.id}${call.name ? ` (${call.name})` : ''}: ${compact(JSON.stringify(call.input ?? {}), 240)}`)
        .join('\n')
    : '- none';
  const prompt = [
    'Continue the interrupted session using the recovered transcript evidence.',
    '',
    'Original task:',
    session.task,
    '',
    'Recovery status:',
    `- Resume point: ${state.resumePoint}`,
    `- Pending tool calls: ${state.pendingToolCalls.length}`,
    `- Last verification: ${state.lastVerification?.status ?? 'none'}`,
    ...(state.lastContextUsage
      ? [
          `- Last context usage: ${state.lastContextUsage.estimatedTokensAfter}/${state.lastContextUsage.tokenBudget} estimated tokens; compacted: ${
            state.lastContextUsage.compacted ? 'yes' : 'no'
          }`,
        ]
      : []),
    '',
    'Important constraints:',
    '- Do not assume pending tool calls succeeded.',
    '- Do not repeat destructive actions unless the transcript proves they did not run.',
    '- Inspect current workspace state before editing.',
    '',
    'Last final summary:',
    state.lastFinalSummary ?? 'none',
    '',
    'Pending tool calls:',
    pending,
  ].join('\n');
  return compact(prompt, maxChars);
}

function stringField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return JSON.stringify(value);
}

function contextUsageFromEvent(event: SessionEvent): ContextUsageReport | undefined {
  const buildReport = event.buildReport;
  if (!isRecord(buildReport)) return undefined;
  const usage = buildReport.usage;
  if (!isRecord(usage)) return undefined;
  if (
    typeof usage.tokenBudget !== 'number' ||
    typeof usage.estimatedTokensAfter !== 'number' ||
    typeof usage.percentageOfBudget !== 'number' ||
    typeof usage.compacted !== 'boolean'
  ) {
    return undefined;
  }
  return usage as unknown as ContextUsageReport;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compact(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 30))}\n... truncated ...`;
}
