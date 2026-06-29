import type { TuiResumeSummary, TuiSessionSummary, TuiSnapshot } from './TuiTypes.js';
import { renderTuiDashboard, renderTuiPalette } from './TuiScreen.js';

export function renderTuiBanner(snapshot: TuiSnapshot): string {
  return renderTuiDashboard({ snapshot, activePanel: 'dashboard', timelineSize: 0 });
}

export function renderTuiHelp(): string {
  return renderTuiPalette();
}

export function renderSessionList(sessions: TuiSessionSummary[]): string {
  if (sessions.length === 0) return 'Sessions: none';
  return ['Sessions:', ...sessions.map((session) => `${session.id}\t${session.status}\t${session.mode}\t${session.updatedAt}\t${session.name ?? session.task}`)].join('\n');
}

export function renderResumeSummary(summary: TuiResumeSummary): string {
  return [
    `Attached session ${summary.sessionId}`,
    `Task: ${summary.task}`,
    `Resume point: ${summary.resumePoint}`,
    `Continuable: ${summary.continuable ? 'yes' : 'no'}`,
    `Reconstructed messages: ${summary.reconstructedMessages}`,
    `Pending tool calls: ${summary.pendingToolCalls}`,
    summary.warnings.length ? `Warnings: ${summary.warnings.join('; ')}` : 'Warnings: none',
  ].join('\n');
}

export function renderRunFooter(sessionId: string, activitySummary?: string): string {
  return [activitySummary, `Session: ${sessionId}`].filter(Boolean).join('\n');
}
