import type { SessionEvent, SessionRecord } from '../session/Session.js';
import { buildSessionRecoveryReport, type SessionRecoveryReport } from '../session/SessionRecovery.js';
import type { ContextUsageReport } from '../context/ContextUsage.js';
import { aggregateUsageEvents } from '../cost/CostEstimator.js';

export interface TraceJson {
  session: Omit<SessionRecord, 'events'>;
  recovery: SessionRecoveryReport;
  events: SessionEvent[];
}

export class TraceFormatter {
  text(session: SessionRecord, recovery = buildSessionRecoveryReport(session)): string {
    const contextUsage = latestContextUsage(session);
    const prompt = latestPromptEvent(session);
    const usage = aggregateUsageEvents(session.events);
    return [
      `Trace ${session.id}`,
      `Task: ${session.task}`,
      `Mode: ${session.mode}`,
      `Model: ${session.model}`,
      '',
      'Recovery:',
      `- Continuable: ${recovery.continuable ? 'yes' : 'no'}`,
      `- Resume point: ${recovery.resumePoint}`,
      `- Pending tool calls: ${recovery.pendingToolCalls.length}`,
      recovery.warnings.length ? recovery.warnings.map((warning) => `- ${warning.code}: ${warning.message}`).join('\n') : '- ok',
      ...(contextUsage ? ['', formatContextUsageLine(contextUsage)] : []),
      ...(prompt ? [formatPromptLine(prompt)] : []),
      ...(usage.totalTokens > 0 ? [formatModelUsageLine(usage)] : []),
      '',
      'Timeline:',
      ...session.events.map((event, index) => `${index + 1}. ${formatEvent(event)}`),
    ].join('\n');
  }

  markdown(session: SessionRecord, recovery = buildSessionRecoveryReport(session)): string {
    const contextUsage = latestContextUsage(session);
    const prompt = latestPromptEvent(session);
    const usage = aggregateUsageEvents(session.events);
    return [
      `# Trace ${session.id}`,
      '',
      `- Task: ${session.task}`,
      `- Mode: ${session.mode}`,
      `- Model: ${session.model}`,
      `- Events: ${session.events.length}`,
      '',
      '## Recovery',
      '',
      `- Continuable: ${recovery.continuable ? 'yes' : 'no'}`,
      `- Resume point: ${recovery.resumePoint}`,
      `- Pending tool calls: ${recovery.pendingToolCalls.length}`,
      ...(recovery.warnings.length
        ? recovery.warnings.map((warning) => `- ${warning.code}: ${warning.message}`)
        : ['- ok']),
      ...(contextUsage
        ? [
            '',
            '## Context Usage',
            '',
            `- Estimated tokens: ${contextUsage.estimatedTokensAfter}/${contextUsage.tokenBudget}`,
            `- Budget used: ${contextUsage.percentageOfBudget}%`,
            `- Compacted: ${contextUsage.compacted ? 'yes' : 'no'}`,
            `- Tokens saved: ${contextUsage.tokensSaved}`,
          ]
        : []),
      ...(prompt || usage.totalTokens > 0
        ? [
            '',
            '## Prompt And Model Usage',
            '',
            ...(prompt ? [`- ${formatPromptLine(prompt)}`] : []),
            ...(usage.totalTokens > 0 ? [`- ${formatModelUsageLine(usage)}`] : []),
          ]
        : []),
      '',
      '## Timeline',
      '',
      ...session.events.map((event, index) => `${index + 1}. ${formatEvent(event)}`),
      '',
    ].join('\n');
  }

  json(session: SessionRecord, recovery = buildSessionRecoveryReport(session)): TraceJson {
    const { events, ...metadata } = session;
    return { session: metadata, recovery, events };
  }
}

interface PromptEventSummary {
  profile: string;
  version: string;
  estimatedTokens: number;
}

function formatEvent(event: SessionEvent): string {
  const ts = typeof event.ts === 'string' ? `${event.ts} ` : '';
  if (event.type === 'tool_call') return `${ts}tool_call ${String(event.name ?? 'unknown')}`;
  if (event.type === 'tool_result') return `${ts}tool_result ${event.isError ? 'error' : 'ok'}`;
  if (event.type === 'verification') return `${ts}verification ${String(event.status ?? 'unknown')}`;
  if (event.type === 'final') return `${ts}final ${oneLine(String(event.summary ?? ''))}`;
  if (event.type === 'context') return `${ts}context ${oneLine(String(event.summary ?? ''))}`;
  if (event.type.startsWith('subagent_')) return `${ts}${event.type} ${String(event.name ?? '')}`.trim();
  return `${ts}${event.type}`;
}

function latestContextUsage(session: SessionRecord): ContextUsageReport | undefined {
  for (const event of [...session.events].reverse()) {
    if (event.type !== 'context') continue;
    const buildReport = event.buildReport;
    if (!isRecord(buildReport)) continue;
    const usage = buildReport.usage;
    if (isContextUsageReport(usage)) return usage;
  }
  return undefined;
}

function latestPromptEvent(session: SessionRecord): PromptEventSummary | undefined {
  for (const event of [...session.events].reverse()) {
    if (event.type !== 'prompt') continue;
    if (typeof event.profile !== 'string' || typeof event.version !== 'string' || typeof event.estimatedTokens !== 'number') {
      continue;
    }
    return { profile: event.profile, version: event.version, estimatedTokens: event.estimatedTokens };
  }
  return undefined;
}

function formatContextUsageLine(usage: ContextUsageReport): string {
  return `Context usage: ${usage.estimatedTokensAfter}/${usage.tokenBudget} estimated tokens (${usage.percentageOfBudget}%, compacted: ${
    usage.compacted ? 'yes' : 'no'
  })`;
}

function formatPromptLine(prompt: PromptEventSummary): string {
  return `Prompt: ${prompt.profile}@${prompt.version}, ${prompt.estimatedTokens} estimated tokens`;
}

function formatModelUsageLine(usage: ReturnType<typeof aggregateUsageEvents>): string {
  const cost = usage.pricedEvents > 0 ? `, estimated cost ${usage.currency} ${usage.totalCost}` : ', estimated cost unknown';
  return `Model usage: ${usage.totalTokens} tokens${cost}`;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function isContextUsageReport(value: unknown): value is ContextUsageReport {
  return (
    isRecord(value) &&
    typeof value.tokenBudget === 'number' &&
    typeof value.estimatedTokensAfter === 'number' &&
    typeof value.percentageOfBudget === 'number' &&
    typeof value.compacted === 'boolean'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
