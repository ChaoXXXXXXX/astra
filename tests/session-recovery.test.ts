import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ResumeService } from '../src/session/ResumeService.js';
import { buildSessionRecoveryReport } from '../src/session/SessionRecovery.js';
import { rehydrateSession } from '../src/session/SessionRehydrator.js';
import { SessionStore } from '../src/session/SessionStore.js';

async function tempStore() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-session-recovery-'));
  return new SessionStore(workspace);
}

describe('session recovery reports', () => {
  test('clean completed sessions report final summary and disabled continuation', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'inspect auth', mode: 'plan', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'inspect auth' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'auth' } });
    await store.append(session.id, { type: 'tool_result', id: 'call_1', content: 'src/auth.ts:1 auth' });
    await store.append(session.id, { type: 'final', summary: 'done' });

    const report = buildSessionRecoveryReport(await store.load(session.id));

    expect(report.sessionId).toBe(session.id);
    expect(report.eventCount).toBe(5);
    expect(report.recoverable).toBe(true);
    expect(report.lastFinalSummary).toBe('done');
    expect(report.lastTool).toEqual({ id: 'call_1', name: 'grep', status: 'ok' });
    expect(report.continuable).toBe(false);
    expect(report.resumePoint).toBe('complete');
    expect(report.warnings).toEqual([expect.objectContaining({ code: 'completed_session' })]);
  });

  test('unmatched tool results and missing final events are reported', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'repair trace', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'tool_result', id: 'missing_call', content: 'orphaned result' });

    const report = buildSessionRecoveryReport(await store.load(session.id));

    expect(report.recoverable).toBe(true);
    expect(report.lastFinalSummary).toBeUndefined();
    expect(report.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'unmatched_tool_result', eventIndex: 2 }),
        expect.objectContaining({ code: 'missing_final' }),
      ]),
    );
  });

  test('ResumeService returns the session with recovery metadata', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'resume me', mode: 'chat', model: 'mock' });
    await store.append(session.id, { type: 'final', summary: 'ready' });

    const resumed = await new ResumeService(store).resume(session.id);

    expect(resumed.session.id).toBe(session.id);
    expect(resumed.recovery.lastFinalSummary).toBe('ready');
  });

  test('ResumeService returns rehydrated state and resume prompt', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'resume me', mode: 'chat', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'resume me' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'x' } });

    const resumed = await new ResumeService(store).resume(session.id);

    expect(resumed.rehydrated.resumePoint).toBe('pending_tool_call');
    expect(resumed.resumePrompt).toContain('Original task');
  });

  test('ResumeService creates a follow-up session with parent provenance for continuable sessions', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'resume followup', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'resume followup' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'x' } });

    const followup = await new ResumeService(store).createFollowUp(session.id);
    const loaded = await store.load(followup.session.id);

    expect(followup.parent.id).toBe(session.id);
    expect(followup.session.task).toContain('Resume session');
    expect(loaded.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'resume_from', parentSessionId: session.id, resumePoint: 'pending_tool_call' }),
      ]),
    );
  });

  test('ResumeService refuses completed sessions unless forced', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'already done', mode: 'plan', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'already done' });
    await store.append(session.id, { type: 'final', summary: 'done' });

    await expect(new ResumeService(store).createFollowUp(session.id)).rejects.toThrow('Session is not continuable');
    await expect(new ResumeService(store).createFollowUp(session.id, { force: true })).resolves.toMatchObject({
      parent: expect.objectContaining({ id: session.id }),
    });
  });

  test('rehydrates an interrupted session with a pending tool call', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'fix auth', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'fix auth' });
    await store.append(session.id, { type: 'assistant_text', content: 'I will inspect auth.' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'auth' } });

    const state = rehydrateSession(await store.load(session.id));

    expect(state.continuable).toBe(true);
    expect(state.resumePoint).toBe('pending_tool_call');
    expect(state.pendingToolCalls).toEqual([{ id: 'call_1', name: 'grep', input: { pattern: 'auth' }, eventIndex: 4 }]);
    expect(state.messages).toEqual(
      expect.arrayContaining([
        { role: 'user', content: 'fix auth' },
        { role: 'assistant', content: 'I will inspect auth.', toolCalls: [{ id: 'call_1', name: 'grep', input: { pattern: 'auth' } }] },
      ]),
    );
    expect(state.resumePrompt).toContain('Do not assume pending tool calls succeeded');
  });

  test('rehydrates a session after a tool result without fabricating pending calls', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'inspect auth', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'inspect auth' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'auth' } });
    await store.append(session.id, { type: 'tool_result', id: 'call_1', content: 'src/auth.ts:1 auth' });
    await store.append(session.id, { type: 'verification', status: 'passed', command: 'pnpm test', summary: 'Tests passed' });

    const state = rehydrateSession(await store.load(session.id));

    expect(state.continuable).toBe(true);
    expect(state.resumePoint).toBe('after_tool_result');
    expect(state.pendingToolCalls).toEqual([]);
    expect(state.lastVerification).toEqual({ status: 'passed', command: 'pnpm test', summary: 'Tests passed' });
    expect(state.messages).toEqual(
      expect.arrayContaining([
        { role: 'tool', toolCallId: 'call_1', content: 'src/auth.ts:1 auth' },
      ]),
    );
  });

  test('completed sessions are recoverable but not continuable by default', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'done task', mode: 'plan', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'done task' });
    await store.append(session.id, { type: 'final', summary: 'done' });

    const state = rehydrateSession(await store.load(session.id));

    expect(state.continuable).toBe(false);
    expect(state.resumePoint).toBe('complete');
    expect(state.resumePrompt).toContain('Last final summary');
  });

  test('rehydration drops unsupported events with bounded samples', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'weird trace', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'weird trace' });
    await store.append(session.id, { type: 'hook_event', event: 'PreToolUse', decision: 'allow' });
    await store.append(session.id, { type: 'memory_proposal', proposals: [] });

    const state = rehydrateSession(await store.load(session.id));

    expect(state.droppedEvents.count).toBe(2);
    expect(state.droppedEvents.samples).toHaveLength(2);
    expect(state.droppedEvents.samples[0]).toMatchObject({ type: 'hook_event', reason: expect.stringContaining('not a model message') });
  });

  test('rehydration preserves last context usage in the resume prompt', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'continue compacted context', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'continue compacted context' });
    await store.append(session.id, {
      type: 'context',
      summary: 'Project type: Node',
      buildReport: {
        usage: {
          tokenBudget: 100,
          compactThresholdPercent: 75,
          compactThresholdTokens: 75,
          estimatedTokensBefore: 120,
          estimatedTokensAfter: 70,
          percentageOfBudget: 70,
          compacted: true,
          tokensSaved: 50,
          categories: [],
          sections: [],
        },
      },
    });

    const state = rehydrateSession(await store.load(session.id));

    expect(state.lastContextUsage).toEqual(expect.objectContaining({ estimatedTokensAfter: 70, tokenBudget: 100, compacted: true }));
    expect(state.resumePrompt).toContain('Last context usage: 70/100 estimated tokens; compacted: yes');
  });

  test('recovery report includes continuation metadata and pending tool warnings', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'continue me', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'continue me' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'todo' } });

    const report = buildSessionRecoveryReport(await store.load(session.id));

    expect(report.continuable).toBe(true);
    expect(report.resumePoint).toBe('pending_tool_call');
    expect(report.pendingToolCalls).toEqual([expect.objectContaining({ id: 'call_1', name: 'grep' })]);
    expect(report.reconstructedMessages).toBeGreaterThan(0);
    expect(report.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'pending_tool_call' })]));
  });

  test('duplicate tool results are reported without crashing recovery', async () => {
    const store = await tempStore();
    const session = await store.create({ task: 'duplicate result', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'duplicate result' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: {} });
    await store.append(session.id, { type: 'tool_result', id: 'call_1', content: 'first' });
    await store.append(session.id, { type: 'tool_result', id: 'call_1', content: 'second' });

    const report = buildSessionRecoveryReport(await store.load(session.id));

    expect(report.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'duplicate_tool_result' })]));
  });
});
