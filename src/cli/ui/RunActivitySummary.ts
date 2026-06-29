import type { SessionEvent } from '../../session/Session.js';

export function renderRunActivitySummary(events: SessionEvent[], elapsedMs: number): string {
  const counters = summarizeRunActivity(events);
  const parts = [`Thought for ${formatElapsed(elapsedMs)}`];
  if (counters.readFiles) parts.push(`read ${plural(counters.readFiles, 'file')}`);
  if (counters.listedDirectories) parts.push(`listed ${plural(counters.listedDirectories, 'directory', 'directories')}`);
  if (counters.searches) parts.push(`searched ${plural(counters.searches, 'time')}`);
  if (counters.shellCommands) parts.push(`ran ${plural(counters.shellCommands, 'shell command')}`);
  if (counters.otherTools) parts.push(`used ${plural(counters.otherTools, 'tool')}`);
  if (counters.tokens) parts.push(`${counters.tokens} tokens`);
  return parts.join(', ');
}

function summarizeRunActivity(events: SessionEvent[]): {
  readFiles: number;
  listedDirectories: number;
  searches: number;
  shellCommands: number;
  otherTools: number;
  tokens: number;
} {
  const counters = {
    readFiles: 0,
    listedDirectories: 0,
    searches: 0,
    shellCommands: 0,
    otherTools: 0,
    tokens: 0,
  };
  for (const event of events) {
    if (event.type === 'tool_call' || event.type === 'subagent_tool_call') {
      const name = String(event.name ?? event.tool ?? '');
      if (name === 'read_file') counters.readFiles += 1;
      else if (name === 'list_files') counters.listedDirectories += 1;
      else if (name === 'grep') counters.searches += 1;
      else if (name === 'run_command' || name === 'run_tests' || name.includes('shell')) counters.shellCommands += 1;
      else counters.otherTools += 1;
    }
    if (event.type === 'model_usage' && isRecord(event.usage)) {
      counters.tokens += numberField(event.usage.totalTokens) || numberField(event.usage.inputTokens) + numberField(event.usage.outputTokens);
    }
  }
  return counters;
}

function formatElapsed(elapsedMs: number): string {
  return `${Math.max(1, Math.round(elapsedMs / 1000))}s`;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
