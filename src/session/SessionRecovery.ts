import type { SessionEvent, SessionRecord } from './Session.js';
import { rehydrateSession, type DroppedEvents, type PendingToolCall, type ResumePoint } from './SessionRehydrator.js';

export interface SessionRecoveryWarning {
  code:
    | 'missing_session_start'
    | 'duplicate_session_start'
    | 'unmatched_tool_result'
    | 'missing_final'
    | 'pending_tool_call'
    | 'duplicate_tool_result'
    | 'missing_user'
    | 'unsupported_event'
    | 'completed_session';
  message: string;
  eventIndex?: number;
}

export interface SessionRecoveryReport {
  sessionId: string;
  eventCount: number;
  recoverable: boolean;
  continuable: boolean;
  resumePoint: ResumePoint;
  warnings: SessionRecoveryWarning[];
  pendingToolCalls: PendingToolCall[];
  reconstructedMessages: number;
  droppedEvents: DroppedEvents;
  lastFinalSummary?: string;
  lastVerification?: { status?: string; command?: string; summary?: string };
  lastTool?: {
    id?: string;
    name?: string;
    status: 'ok' | 'error';
  };
}

export function buildSessionRecoveryReport(session: SessionRecord): SessionRecoveryReport {
  const rehydrated = rehydrateSession(session);
  const warnings: SessionRecoveryWarning[] = [];
  const toolCalls = new Map<string, SessionEvent>();
  const toolResults = new Set<string>();
  let sessionStartCount = 0;
  let lastFinalSummary: string | undefined;
  let lastTool: SessionRecoveryReport['lastTool'];
  let sawUser = false;

  session.events.forEach((event, index) => {
    if (event.type === 'session_start') sessionStartCount += 1;
    if (event.type === 'user') sawUser = true;

    if (event.type === 'tool_call') {
      const id = typeof event.id === 'string' ? event.id : `tool_call_${index}`;
      toolCalls.set(id, event);
      lastTool = {
        id,
        name: typeof event.name === 'string' ? event.name : undefined,
        status: 'ok',
      };
    }

    if (event.type === 'tool_result') {
      const id = typeof event.id === 'string' ? event.id : undefined;
      const matchingCall = id ? toolCalls.get(id) : undefined;
      if (id && matchingCall && toolResults.has(id)) {
        warnings.push({
          code: 'duplicate_tool_result',
          eventIndex: index + 1,
          message: `tool_result at event ${index + 1} duplicates result for ${id}`,
        });
      }
      if (id && matchingCall) toolResults.add(id);
      if (!id || !matchingCall) {
        warnings.push({
          code: 'unmatched_tool_result',
          eventIndex: index + 1,
          message: `tool_result at event ${index + 1} does not match a previous tool_call`,
        });
      }
      lastTool = {
        id,
        name: typeof matchingCall?.name === 'string' ? matchingCall.name : undefined,
        status: event.isError ? 'error' : 'ok',
      };
    }

    if (event.type === 'final' && typeof event.summary === 'string') {
      lastFinalSummary = event.summary;
    }
  });

  if (sessionStartCount === 0) {
    warnings.push({ code: 'missing_session_start', message: 'session_start event is missing' });
  }
  if (sessionStartCount > 1) {
    warnings.push({ code: 'duplicate_session_start', message: 'multiple session_start events were found' });
  }
  if (!lastFinalSummary) {
    warnings.push({ code: 'missing_final', message: 'final summary event is missing' });
  }
  if (!sawUser) {
    warnings.push({ code: 'missing_user', message: 'user event is missing' });
  }
  for (const call of rehydrated.pendingToolCalls) {
    warnings.push({
      code: 'pending_tool_call',
      eventIndex: call.eventIndex,
      message: `tool_call ${call.id} has no matching tool_result`,
    });
  }
  for (const sample of rehydrated.droppedEvents.samples) {
    warnings.push({
      code: 'unsupported_event',
      eventIndex: sample.eventIndex,
      message: `${sample.type} ignored during message reconstruction: ${sample.reason}`,
    });
  }
  if (lastFinalSummary) {
    warnings.push({ code: 'completed_session', message: 'final summary exists; continuation is disabled by default' });
  }

  return {
    sessionId: session.id,
    eventCount: session.events.length,
    recoverable: sessionStartCount > 0,
    continuable: rehydrated.continuable,
    resumePoint: rehydrated.resumePoint,
    warnings,
    pendingToolCalls: rehydrated.pendingToolCalls,
    reconstructedMessages: rehydrated.messages.length,
    droppedEvents: rehydrated.droppedEvents,
    lastFinalSummary,
    lastVerification: rehydrated.lastVerification,
    lastTool,
  };
}
