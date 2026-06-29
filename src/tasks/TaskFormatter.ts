import type { BackgroundTaskRecord } from './BackgroundTask.js';

export function formatTaskList(tasks: BackgroundTaskRecord[]): string {
  if (tasks.length === 0) return 'Tasks: none';
  return ['Tasks:', ...tasks.map((task) => `${task.id}\t${task.status}\t${task.type}\t${task.worker ?? '-'}\t${task.updatedAt}\t${task.title}`)].join('\n');
}

export function formatAgentTaskBoard(tasks: BackgroundTaskRecord[]): string {
  const agentTasks = tasks.filter((task) => task.type === 'agent' || task.worker === 'AgentTeam' || task.type === 'workflow');
  if (agentTasks.length === 0) return 'Agent Board\n0 tasks';
  const running = agentTasks.filter((task) => task.status === 'running').length;
  const complete = agentTasks.filter((task) => task.status === 'complete').length;
  const failed = agentTasks.filter((task) => task.status === 'failed').length;
  const cancelled = agentTasks.filter((task) => task.status === 'cancelled').length;
  return [
    'Agent Board',
    `${agentTasks.length} tasks (${running} running, ${complete} complete, ${failed} failed, ${cancelled} cancelled)`,
    '',
    ...agentTasks.map((task) => {
      const lastEvent = task.events.at(-1);
      const eventSummary = lastEvent ? `  latest: ${lastEvent.type}${lastEvent.message ? `: ${oneLine(lastEvent.message, 120)}` : ''}` : undefined;
      const agents = formatAgentMembers(task.events, task.status);
      return [
        `${task.id}\t${task.status}\t${task.worker ?? '-'}\t${task.updatedAt}`,
        `  ${oneLine(task.title, 140)}`,
        agents ? `  agents: ${agents}` : undefined,
        task.summary ? `  summary: ${oneLine(task.summary, 160)}` : undefined,
        eventSummary,
      ]
        .filter((line) => line !== undefined)
        .join('\n');
    }),
  ].join('\n');
}

export function formatAgentResultComparison(task: BackgroundTaskRecord): string {
  const rows = new Map<string, { status: string; summary: string }>();
  for (const event of task.events) {
    const name = typeof event.name === 'string' ? event.name : event.message;
    if (typeof name !== 'string' || !name.endsWith('Agent')) continue;
    if (event.type === 'agent_start') rows.set(name, { status: 'running', summary: '' });
    if (event.type === 'agent_complete') rows.set(name, { status: 'complete', summary: stringField(event.summary) || stringField(event.message) });
    if (event.type === 'agent_failed') rows.set(name, { status: 'failed', summary: stringField(event.error) || stringField(event.summary) || stringField(event.message) });
    if (event.type === 'agent_cancelled') rows.set(name, { status: 'cancelled', summary: stringField(event.error) || stringField(event.summary) || stringField(event.message) });
  }
  if (rows.size === 0) {
    return ['Agent Result Comparison', `Task: ${task.id}`, 'No agent result events recorded.'].join('\n');
  }
  return [
    'Agent Result Comparison',
    `Task: ${task.id}`,
    `Title: ${oneLine(task.title, 140)}`,
    '',
    'Agent\tStatus\tSummary',
    ...[...rows.entries()].map(([name, row]) => `${name}\t${row.status}\t${oneLine(row.summary || '-', 180)}`),
  ].join('\n');
}

export function formatTaskDetail(task: BackgroundTaskRecord): string {
  return [
    `Task ${task.id}`,
    `Title: ${task.title}`,
    `Type: ${task.type}`,
    `Status: ${task.status}`,
    `Worker: ${task.worker ?? '-'}`,
    `Parent session: ${task.parentSessionId ?? '-'}`,
    `Parent task: ${task.parentTaskId ?? '-'}`,
    `Session: ${task.sessionId ?? '-'}`,
    task.summary ? `Summary: ${task.summary}` : undefined,
    '',
    'Events:',
    ...task.events.map((event, index) => `${index + 1}. ${event.ts ?? ''} ${event.type}${event.message ? `: ${event.message}` : ''}`.trim()),
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function oneLine(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function formatAgentMembers(events: BackgroundTaskRecord['events'], taskStatus: BackgroundTaskRecord['status']): string | undefined {
  const states = new Map<string, string>();
  for (const event of events) {
    const name = typeof event.name === 'string' ? event.name : event.message;
    if (typeof name !== 'string' || !name.endsWith('Agent')) continue;
    if (event.type === 'agent_start') states.set(name, 'running');
    if (event.type === 'agent_complete') states.set(name, 'complete');
    if (event.type === 'agent_failed') states.set(name, 'failed');
    if (event.type === 'agent_cancelled') states.set(name, 'cancelled');
  }
  if (states.size === 0) return undefined;
  if (taskStatus === 'cancelled') {
    for (const [name, state] of states.entries()) {
      if (state === 'running') states.set(name, 'cancelled');
    }
  }
  return [...states.entries()].map(([name, state]) => `${name} ${state}`).join(', ');
}
