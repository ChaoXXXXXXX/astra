import { describe, expect, test } from 'vitest';
import type { SessionRecord } from '../src/session/Session.js';
import { buildSessionRecoveryReport } from '../src/session/SessionRecovery.js';
import { TraceFormatter } from '../src/trace/TraceFormatter.js';

function session(): SessionRecord {
  return {
    id: 's_trace',
    task: 'inspect auth',
    mode: 'act',
    model: 'mock',
    createdAt: '2026-06-27T00:00:00.000Z',
    updatedAt: '2026-06-27T00:00:01.000Z',
    status: 'running',
    events: [
      { type: 'session_start', ts: '2026-06-27T00:00:00.000Z', sessionId: 's_trace' },
      {
        type: 'context',
        ts: '2026-06-27T00:00:00.100Z',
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
      },
      {
        type: 'prompt',
        ts: '2026-06-27T00:00:00.150Z',
        profile: 'default',
        version: '1',
        estimatedTokens: 88,
        sections: [{ name: 'identity', estimatedTokens: 12 }],
      },
      { type: 'tool_call', ts: '2026-06-27T00:00:00.200Z', id: 'call_1', name: 'grep', input: { pattern: 'auth' } },
      { type: 'tool_result', ts: '2026-06-27T00:00:00.300Z', id: 'call_1', content: 'src/auth.ts:1 auth' },
      {
        type: 'model_usage',
        ts: '2026-06-27T00:00:00.350Z',
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 },
        cost: { currency: 'USD', inputCost: 0.001, outputCost: 0.004, totalCost: 0.005 },
      },
      { type: 'verification', ts: '2026-06-27T00:00:00.400Z', status: 'passed', command: 'pnpm test' },
      { type: 'final', ts: '2026-06-27T00:00:01.000Z', summary: 'done' },
    ],
  };
}

describe('TraceFormatter', () => {
  test('renders text, Markdown, and JSON with important session details', () => {
    const formatter = new TraceFormatter();
    const recovery = buildSessionRecoveryReport(session());

    const text = formatter.text(session(), recovery);
    const markdown = formatter.markdown(session(), recovery);
    const json = formatter.json(session(), recovery);

    expect(text).toContain('Trace s_trace');
    expect(text).toContain('tool_call grep');
    expect(text).toContain('verification passed');
    expect(text).toContain('final done');
    expect(text).toContain('Resume point: complete');
    expect(text).toContain('Pending tool calls: 0');
    expect(text).toContain('Context usage: 70/100 estimated tokens');
    expect(text).toContain('Prompt: default@1, 88 estimated tokens');
    expect(text).toContain('Model usage: 3000 tokens, estimated cost USD 0.005');
    expect(markdown).toContain('# Trace s_trace');
    expect(markdown).toContain('## Recovery');
    expect(markdown).toContain('- Resume point: complete');
    expect(markdown).toContain('## Context Usage');
    expect(markdown).toContain('- Estimated tokens: 70/100');
    expect(markdown).toContain('## Prompt And Model Usage');
    expect(markdown).toContain('- Prompt: default@1, 88 estimated tokens');
    expect(markdown).toContain('- Model usage: 3000 tokens, estimated cost USD 0.005');
    expect(json.recovery.sessionId).toBe('s_trace');
    expect((json.events[1].buildReport as any).usage.compacted).toBe(true);
    expect(json.events).toHaveLength(8);
  });
});
