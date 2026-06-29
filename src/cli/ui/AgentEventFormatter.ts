import type { SessionEvent } from '../../session/Session.js';

export function formatAgentEvent(event: SessionEvent): string | undefined {
  if (event.type === 'assistant_text') return undefined;
  if (event.type === 'final') return undefined;
  if (event.type === 'context') return undefined;
  if (event.type === 'prompt') return undefined;
  if (event.type === 'tool_call') return undefined;
  if (event.type === 'tool_result') return undefined;
  if (event.type === 'model_fallback') return `model fallback ${String(event.from ?? 'unknown')} -> ${String(event.to ?? 'unknown')}: ${oneLine(stringField(event.reason), 120)}`;
  if (event.type === 'model_usage') return formatModelUsage(event);
  if (event.type === 'verification') return formatVerification(event);
  if (event.type === 'checkpoint_created') return undefined;
  if (event.type === 'cancelled') return `cancelled ${oneLine(stringField(event.summary) || stringField(event.reason), 180)}`;
  if (event.type === 'model_error') return `model error ${oneLine(stringField(event.error), 180)}`;
  if (event.type === 'hook_event') return `hook ${String(event.event ?? 'unknown')} ${String(event.decision ?? 'unknown')}`;
  if (event.type === 'memory_proposal') return 'memory proposal created';
  return `${event.type}`;
}

function formatModelUsage(event: SessionEvent): string {
  const usage = isRecord(event.usage) ? event.usage : {};
  const totalTokens = numberField(usage.totalTokens) || numberField(usage.inputTokens) + numberField(usage.outputTokens);
  const cost = isRecord(event.cost) && typeof event.cost.currency === 'string' && typeof event.cost.totalCost === 'number'
    ? ` (${event.cost.currency} ${event.cost.totalCost})`
    : '';
  return `model ${String(event.model ?? 'unknown')} used ${totalTokens} tokens${cost}`;
}

function formatVerification(event: SessionEvent): string {
  const command = typeof event.command === 'string' && event.command ? ` ${event.command}` : '';
  const summary = typeof event.summary === 'string' && event.summary ? `: ${oneLine(event.summary, 140)}` : '';
  return `verification ${String(event.status ?? 'unknown')}${command}${summary}`;
}

function oneLine(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}

function stringField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return JSON.stringify(value);
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
