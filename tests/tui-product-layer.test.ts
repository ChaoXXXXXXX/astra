import { describe, expect, test } from 'vitest';
import { parseTuiInput } from '../src/cli/tui/TuiCommandRouter.js';
import { formatTuiEvent } from '../src/cli/tui/TuiEventFormatter.js';
import { renderRunFooter } from '../src/cli/tui/TuiRenderer.js';
import { TuiWorkbench } from '../src/cli/tui/TuiWorkbench.js';
import { renderRunActivitySummary } from '../src/cli/ui/RunActivitySummary.js';

describe('TUI product interaction layer', () => {
  test('formatTuiEvent hides structural and tool-detail events but keeps useful run signals', () => {
    expect(
      formatTuiEvent({
        type: 'context',
        buildReport: {
          usage: {
            estimatedTokensAfter: 120,
            tokenBudget: 1000,
            percentageOfBudget: 12,
            compacted: false,
          },
        },
      }),
    ).toBeUndefined();

    expect(formatTuiEvent({ type: 'prompt', profile: 'default', version: '1', estimatedTokens: 200 })).toBeUndefined();
    expect(formatTuiEvent({ type: 'tool_call', name: 'read_file', input: { path: 'src/auth.ts' } })).toBeUndefined();
    expect(formatTuiEvent({ type: 'tool_result', isError: false, content: 'Read src/auth.ts' })).toBeUndefined();
    expect(formatTuiEvent({ type: 'model_fallback', from: 'primary', to: 'fallback', reason: 'timeout' })).toBe(
      'model fallback primary -> fallback: timeout',
    );
    expect(
      formatTuiEvent({
        type: 'model_usage',
        model: 'mock',
        usage: { totalTokens: 321 },
        cost: { currency: 'USD', inputCost: 0.001, outputCost: 0.002, totalCost: 0.003 },
      }),
    ).toBe('model mock used 321 tokens (USD 0.003)');
    expect(formatTuiEvent({ type: 'verification', status: 'passed', command: 'pnpm test', summary: '117 passed' })).toBe(
      'verification passed pnpm test: 117 passed',
    );
    expect(formatTuiEvent({ type: 'checkpoint_created', checkpointId: 'cp_1', fileCount: 12 })).toBeUndefined();
    expect(formatTuiEvent({ type: 'cancelled', summary: 'Agent run cancelled.' })).toBe('cancelled Agent run cancelled.');
    expect(formatTuiEvent({ type: 'assistant_text', content: 'stream me' })).toBeUndefined();
    expect(formatTuiEvent({ type: 'final', summary: 'done' })).toBeUndefined();
  });

  test('renderRunActivitySummary gives compact per-turn activity totals', () => {
    const summary = renderRunActivitySummary(
      [
        { type: 'tool_call', name: 'read_file', input: { path: 'src/auth.ts' } },
        { type: 'tool_call', name: 'list_files', input: { path: 'src' } },
        { type: 'tool_call', name: 'grep', input: { pattern: 'login' } },
        { type: 'tool_call', name: 'run_command', input: { command: 'pnpm test' } },
        { type: 'tool_call', name: 'run_subagents', input: { task: 'review' } },
        { type: 'model_usage', usage: { totalTokens: 42 } },
      ],
      3400,
    );

    expect(summary).toBe('Thought for 3s, read 1 file, listed 1 directory, searched 1 time, ran 1 shell command, used 1 tool, 42 tokens');
    expect(renderRunFooter('s_1', summary)).toBe(`${summary}\nSession: s_1`);
  });

  test('parseTuiInput routes workbench commands and falls back to agent commands', () => {
    expect(parseTuiInput('/help')).toEqual({ kind: 'control', command: 'help', args: [], raw: '/help' });
    expect(parseTuiInput('/status')).toEqual({ kind: 'control', command: 'status', args: [], raw: '/status' });
    expect(parseTuiInput('/sessions')).toEqual({ kind: 'control', command: 'sessions', args: [], raw: '/sessions' });
    expect(parseTuiInput('/sessions clean')).toEqual({ kind: 'control', command: 'sessions', args: ['clean'], raw: '/sessions clean' });
    expect(parseTuiInput('/resume s_1')).toEqual({ kind: 'control', command: 'resume', args: ['s_1'], raw: '/resume s_1' });
    expect(parseTuiInput('/rename Auth follow-up')).toEqual({ kind: 'control', command: 'rename', args: ['Auth', 'follow-up'], raw: '/rename Auth follow-up' });
    expect(parseTuiInput('/trace')).toEqual({ kind: 'control', command: 'trace', args: [], raw: '/trace' });
    expect(parseTuiInput('/cost')).toEqual({ kind: 'control', command: 'cost', args: [], raw: '/cost' });
    expect(parseTuiInput('/mcp')).toEqual({ kind: 'control', command: 'mcp', args: [], raw: '/mcp' });
    expect(parseTuiInput('/plugins')).toEqual({ kind: 'control', command: 'plugins', args: [], raw: '/plugins' });
    expect(parseTuiInput('/models')).toEqual({ kind: 'control', command: 'models', args: [], raw: '/models' });
    expect(parseTuiInput('/sandbox enable')).toEqual({ kind: 'control', command: 'sandbox', args: ['enable'], raw: '/sandbox enable' });
    expect(parseTuiInput('/sandbox verify')).toEqual({ kind: 'control', command: 'sandbox', args: ['verify'], raw: '/sandbox verify' });
    expect(parseTuiInput('/context fix login')).toEqual({ kind: 'control', command: 'context', args: ['fix login'], raw: '/context fix login' });
    expect(parseTuiInput('/tasks')).toEqual({ kind: 'control', command: 'tasks', args: [], raw: '/tasks' });
    expect(parseTuiInput('/checkpoints')).toEqual({ kind: 'control', command: 'checkpoints', args: [], raw: '/checkpoints' });
    expect(parseTuiInput('/checkpoints restore cp_1')).toEqual({
      kind: 'control',
      command: 'checkpoints',
      args: ['restore', 'cp_1'],
      raw: '/checkpoints restore cp_1',
    });
    expect(parseTuiInput('/checkpoints diff latest')).toEqual({
      kind: 'control',
      command: 'checkpoints',
      args: ['diff', 'latest'],
      raw: '/checkpoints diff latest',
    });
    expect(parseTuiInput('/undo')).toEqual({ kind: 'control', command: 'undo', args: [], raw: '/undo' });
    expect(parseTuiInput('/undo preview')).toEqual({ kind: 'control', command: 'undo', args: ['preview'], raw: '/undo preview' });
    expect(parseTuiInput('@ReviewAgent inspect auth')).toEqual({
      kind: 'agent_mention',
      agents: ['ReviewAgent'],
      task: 'inspect auth',
      raw: '@ReviewAgent inspect auth',
    });
    expect(parseTuiInput('/permissions')).toEqual({ kind: 'control', command: 'permissions', args: [], raw: '/permissions' });
    expect(parseTuiInput('/memory')).toEqual({ kind: 'control', command: 'memory', args: [], raw: '/memory' });
    expect(parseTuiInput('/workspace')).toEqual({ kind: 'control', command: 'workspace', args: [], raw: '/workspace' });
    expect(parseTuiInput('/workspace list')).toEqual({ kind: 'control', command: 'workspace', args: ['list'], raw: '/workspace list' });
    expect(parseTuiInput('/add-dir /tmp/shared')).toEqual({ kind: 'control', command: 'add-dir', args: ['/tmp/shared'], raw: '/add-dir /tmp/shared' });
    expect(parseTuiInput('/dashboard')).toEqual({ kind: 'control', command: 'dashboard', args: [], raw: '/dashboard' });
    expect(parseTuiInput('/timeline')).toEqual({ kind: 'control', command: 'timeline', args: [], raw: '/timeline' });
    expect(parseTuiInput('/palette')).toEqual({ kind: 'control', command: 'palette', args: [], raw: '/palette' });
    expect(parseTuiInput('/clear')).toEqual({ kind: 'control', command: 'clear', args: [], raw: '/clear' });
    expect(parseTuiInput('/stop')).toEqual({ kind: 'control', command: 'stop', args: [], raw: '/stop' });
    expect(parseTuiInput('/exit')).toEqual({ kind: 'control', command: 'exit', args: [], raw: '/exit', exits: true });

    expect(parseTuiInput('/plan inspect auth')).toEqual({
      kind: 'agent',
      command: 'plan',
      mode: 'plan',
      task: 'inspect auth',
      raw: '/plan inspect auth',
    });
    expect(parseTuiInput('fix auth')).toEqual({
      kind: 'agent',
      command: 'prompt',
      mode: 'act',
      task: 'fix auth',
      raw: 'fix auth',
    });
  });

  test('TuiWorkbench exposes panels, attaches resumed sessions, and defaults cost to latest session', async () => {
    const output: string[] = [];
    const agentCalls: Array<Record<string, unknown>> = [];
    const costCalls: string[] = [];
    const checkpointDiffCalls: string[] = [];
    const sessionActions: Array<Record<string, unknown>> = [];

    const workbench = new TuiWorkbench({
      lines: ['/help', '/status', '/workspace', '/add-dir /tmp/shared', '/workspace list', '/sandbox enable', '/sandbox verify', '/tasks', '/checkpoints', '/checkpoints diff latest', '/checkpoints restore cp_1', '/undo preview', '/undo', '@ReviewAgent inspect auth', '/permissions', '/memory', '/sessions', '/sessions clean', '/resume s_parent', '/rename auth follow-up', '/clear', 'continue fixing login', '/cost', '/exit'],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      loadSnapshot: async () => ({
        workspace: '/tmp/demo',
        provider: 'mock',
        model: 'scripted',
        sandbox: 'disabled',
        sessions: 1,
        mcpServers: 1,
        plugins: 1,
      }),
      statusReport: async () => 'STATUS REPORT',
      workspaceReport: async () => 'WORKSPACE root /tmp/demo',
      addWorkspaceDirectory: async (directory) => `Added directory ${directory}`,
      listSessions: async () => [
        {
          id: 's_parent',
          status: 'running',
          mode: 'act',
          updatedAt: '2026-06-28T00:00:00.000Z',
          task: 'fix login',
        },
      ],
      resumeSession: async (id) => ({
        sessionId: id,
        task: 'fix login',
        continuable: true,
        resumePoint: 'after_user',
        reconstructedMessages: 1,
        pendingToolCalls: 0,
        warnings: [],
        messages: [{ role: 'user', content: 'fix login' }],
      }),
      manageSessions: async (action) => {
        sessionActions.push(action);
        if (action.action === 'clean') return 'Removed 2 completed sessions';
        if (action.action === 'rename') return `Renamed ${action.id} to ${action.name}`;
        return `Session action ${action.action}`;
      },
      traceReport: async (id) => `TRACE ${id}`,
      contextReport: async (task) => `CONTEXT ${task}`,
      mcpReport: async () => 'MCP echo enabled',
      pluginsReport: async () => 'PLUGIN local enabled',
      modelsReport: async () => 'MODEL primary mock scripted',
      sandboxReport: async (action) => `SANDBOX ${action ?? 'status'}`,
      tasksReport: async () => 'TASK ExploreAgent complete',
      checkpointsReport: async () => 'CHECKPOINT cp_1 before edit',
      checkpointDiffReport: async (id) => {
        checkpointDiffCalls.push(id);
        return `CHECKPOINT DIFF ${id}`;
      },
      restoreCheckpoint: async (id) => `RESTORED ${id}`,
      permissionsReport: async () => 'PERMISSION write_file allow',
      memoryReport: async () => 'MEMORY project 1',
      costReport: async (id) => {
        costCalls.push(id);
        return `COST ${id}`;
      },
      runAgent: async (input) => {
        agentCalls.push(input as unknown as Record<string, unknown>);
        await input.onEvent?.({
          type: 'context',
          buildReport: {
            usage: {
              estimatedTokensAfter: 10,
              tokenBudget: 100,
              percentageOfBudget: 10,
              compacted: false,
            },
          },
        });
        await input.onEvent?.({ type: 'assistant_text', content: 'continuing ' });
        await input.onEvent?.({ type: 'model_usage', model: 'mock', usage: { totalTokens: 42 } });
        return { sessionId: input.sessionId ?? 's_new', summary: 'continuing done', events: [] };
      },
      runAgents: async (task, agents) => `AGENTS ${agents?.join(',')} ${task}`,
    });

    await workbench.run();

    const rendered = output.join('');
    expect(rendered).toContain('Astra Dashboard');
    expect(rendered).toContain('/status');
    expect(rendered).toContain('STATUS REPORT');
    expect(rendered).toContain('WORKSPACE root /tmp/demo');
    expect(rendered).toContain('Added directory /tmp/shared');
    expect(rendered).toContain('SANDBOX enable');
    expect(rendered).toContain('SANDBOX verify');
    expect(rendered).toContain('TASK ExploreAgent complete');
    expect(rendered).toContain('CHECKPOINT cp_1 before edit');
    expect(rendered).toContain('CHECKPOINT DIFF latest');
    expect(rendered).toContain('RESTORED cp_1');
    expect(rendered).toContain('CHECKPOINT DIFF latest');
    expect(rendered).toContain('RESTORED latest');
    expect(rendered).toContain('AGENTS ReviewAgent inspect auth');
    expect(rendered).toContain('PERMISSION write_file allow');
    expect(rendered).toContain('MEMORY project 1');
    expect(rendered).toContain('s_parent');
    expect(rendered).toContain('Removed 2 completed sessions');
    expect(rendered).toContain('Attached session s_parent');
    expect(rendered).toContain('Renamed s_parent to auth follow-up');
    expect(rendered).toContain('Screen cleared; next agent turn starts a new session.');
    expect(rendered).not.toContain('context 10/100 tokens (10%, compacted: no)');
    expect(rendered).toContain('continuing model mock used 42 tokens');
    expect(rendered).toContain('Session: s_new');
    expect(rendered).toContain('COST s_new');
    expect(rendered).toContain('Bye.');

    expect(sessionActions).toEqual([
      { action: 'clean' },
      { action: 'rename', id: 's_parent', name: 'auth follow-up' },
    ]);
    expect(agentCalls).toHaveLength(1);
    expect(agentCalls[0]).toMatchObject({
      mode: 'act',
      task: 'continue fixing login',
    });
    expect(agentCalls[0]).not.toHaveProperty('sessionId');
    expect(agentCalls[0]).not.toHaveProperty('initialMessages');
    expect(costCalls).toEqual(['s_new']);
    expect(checkpointDiffCalls).toEqual(['latest', 'latest']);
  });

  test('TuiWorkbench manages permissions and runs agent teams from slash commands', async () => {
    const output: string[] = [];
    const permissionActions: Array<Record<string, unknown>> = [];
    const agentTeamCalls: string[] = [];
    const cancelledAgentTasks: string[] = [];

    const workbench = new TuiWorkbench({
      lines: [
        '/permissions allow write_file README.md',
        '/permissions deny run_command rm -rf',
        '/permissions mode yolo',
        '/permissions trust',
        '/permissions safe',
        '/permissions clear',
        '/agents run --agents ExploreAgent,ReviewAgent inspect auth flow',
        '/agents cancel task_123',
        '/agents compare task_123',
        '/agents show task_123',
        '/agents',
        '/exit',
      ],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      loadSnapshot: async () => ({
        workspace: '/tmp/demo',
        provider: 'mock',
        model: 'scripted',
        sandbox: 'disabled',
        sessions: 0,
        mcpServers: 0,
        plugins: 0,
      }),
      statusReport: async () => 'STATUS',
      listSessions: async () => [],
      resumeSession: async () => {
        throw new Error('not used');
      },
      traceReport: async () => 'TRACE',
      contextReport: async () => 'CONTEXT',
      mcpReport: async () => 'MCP',
      pluginsReport: async () => 'PLUGINS',
      modelsReport: async () => 'MODELS',
      tasksReport: async () => 'TASKS',
      permissionsReport: async () => 'PERMISSIONS',
      memoryReport: async () => 'MEMORY',
      costReport: async () => 'COST',
      updatePermissions: async (action) => {
        permissionActions.push(action as unknown as Record<string, unknown>);
        return `PERMISSIONS ${action.action}`;
      },
      agentsReport: async (id?: string, view?: string) => (id ? `AGENTS ${view ?? 'detail'} ${id}` : 'AGENTS LIST'),
      cancelAgentTask: async (id) => {
        cancelledAgentTasks.push(id);
        return `AGENTS CANCELLED ${id}`;
      },
      runAgents: async (task, agents) => {
        agentTeamCalls.push(`${task}:${agents?.join(',') ?? 'default'}`);
        return `AGENTS RUN ${task}`;
      },
      runAgent: async () => ({ sessionId: 's_1', summary: 'unused', events: [] }),
    });

    await workbench.run();

    expect(permissionActions).toEqual([
      { action: 'allow', tool: 'write_file', pattern: 'README.md' },
      { action: 'deny', tool: 'run_command', pattern: 'rm -rf' },
      { action: 'mode', mode: 'yolo' },
      { action: 'profile', profile: 'trust' },
      { action: 'profile', profile: 'safe' },
      { action: 'clear' },
    ]);
    expect(agentTeamCalls).toEqual(['inspect auth flow:ExploreAgent,ReviewAgent']);
    expect(cancelledAgentTasks).toEqual(['task_123']);
    expect(output.join('')).toContain('AGENTS RUN inspect auth flow');
    expect(output.join('')).toContain('AGENTS CANCELLED task_123');
    expect(output.join('')).toContain('AGENTS compare task_123');
    expect(output.join('')).toContain('AGENTS detail task_123');
    expect(output.join('')).toContain('AGENTS LIST');
  });

  test('TuiWorkbench exposes /stop as an active-run cancellation command', async () => {
    const output: string[] = [];
    const workbench = new TuiWorkbench({
      lines: ['/stop', '/exit'],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      loadSnapshot: async () => ({
        workspace: '/tmp/demo',
        provider: 'mock',
        model: 'scripted',
        sandbox: 'disabled',
        sessions: 0,
        mcpServers: 0,
        plugins: 0,
      }),
      statusReport: async () => 'STATUS',
      listSessions: async () => [],
      resumeSession: async () => {
        throw new Error('not used');
      },
      traceReport: async () => 'TRACE',
      contextReport: async () => 'CONTEXT',
      mcpReport: async () => 'MCP',
      pluginsReport: async () => 'PLUGINS',
      modelsReport: async () => 'MODELS',
      tasksReport: async () => 'TASKS',
      permissionsReport: async () => 'PERMISSIONS',
      memoryReport: async () => 'MEMORY',
      costReport: async () => 'COST',
      runAgent: async () => ({ sessionId: 's_1', summary: 'unused', events: [] }),
    });

    await workbench.run();

    expect(output.join('')).toContain('No active run to stop.');
  });
});
