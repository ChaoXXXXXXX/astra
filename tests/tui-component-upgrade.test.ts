import { describe, expect, test } from 'vitest';
import { renderCapabilityPanel } from '../src/cli/tui/components/CapabilityPanelComponent.js';
import { renderCommandPalette } from '../src/cli/tui/components/CommandPaletteComponent.js';
import { renderDashboard } from '../src/cli/tui/components/DashboardComponent.js';
import { renderTimeline } from '../src/cli/tui/components/TimelineComponent.js';
import { renderTuiDashboard, renderTuiTimeline } from '../src/cli/tui/TuiScreen.js';
import { TuiWorkbench } from '../src/cli/tui/TuiWorkbench.js';

const snapshot = {
  workspace: '/tmp/demo',
  provider: 'mock',
  model: 'scripted',
  sandbox: 'disabled',
  sessions: 2,
  mcpServers: 1,
  plugins: 3,
  activeSessionId: 's_active',
};

describe('TUI component upgrade', () => {
  test('dashboard component renders the workbench shell as structured sections', () => {
    const rendered = renderDashboard({
      snapshot,
      activePanel: 'dashboard',
      timelineSize: 4,
      lastCommand: '/status',
    });

    expect(rendered).toContain('Astra Dashboard');
    expect(rendered).toContain('Workspace: /tmp/demo');
    expect(rendered).toContain('Model: mock/scripted');
    expect(rendered).toContain('Sessions: 2');
    expect(rendered).toContain('MCP servers: 1');
    expect(rendered).toContain('Plugins: 3');
    expect(rendered).toContain('Active session: s_active');
    expect(rendered).toContain('Timeline items: 4');
  });

  test('command palette and capability panel render reusable component output', () => {
    const palette = renderCommandPalette();
    const panel = renderCapabilityPanel({ title: 'Tasks', body: 'Tasks:\ntask_1 complete' });

    expect(palette).toContain('Command Palette');
    expect(palette).toContain('/dashboard');
    expect(palette).toContain('/timeline');
    expect(palette).toContain('/tasks');
    expect(panel).toContain('Tasks');
    expect(panel).toContain('task_1 complete');
  });

  test('timeline component renders bounded message and event history', () => {
    const rendered = renderTimeline(
      [
        { role: 'user', text: 'fix login' },
        { role: 'event', text: 'context 10/100 tokens' },
        { role: 'assistant', text: 'reading files' },
      ],
      { limit: 2 },
    );

    expect(rendered).toContain('Timeline');
    expect(rendered).not.toContain('fix login');
    expect(rendered).toContain('context 10/100 tokens');
    expect(rendered).toContain('reading files');
  });

  test('screen orchestrator composes dashboard and timeline components', () => {
    expect(renderTuiDashboard({ snapshot, activePanel: 'dashboard', timelineSize: 1 })).toContain('Astra Dashboard');
    expect(renderTuiTimeline([{ role: 'event', text: 'tool read_file' }])).toContain('tool read_file');
  });

  test('workbench records prompts and events into a componentized timeline', async () => {
    const output: string[] = [];
    const workbench = new TuiWorkbench({
      lines: ['/dashboard', 'fix login', '/timeline', '/palette', '/exit'],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      loadSnapshot: async () => snapshot,
      statusReport: async () => 'STATUS',
      listSessions: async () => [],
      resumeSession: async (id) => ({
        sessionId: id,
        task: 'resume task',
        continuable: true,
        resumePoint: 'after_user',
        reconstructedMessages: 1,
        pendingToolCalls: 0,
        warnings: [],
        messages: [{ role: 'user', content: 'resume task' }],
      }),
      traceReport: async (id) => `TRACE ${id}`,
      contextReport: async (task) => `CONTEXT ${task}`,
      mcpReport: async () => 'MCP',
      pluginsReport: async () => 'PLUGINS',
      modelsReport: async () => 'MODELS',
      tasksReport: async () => 'TASKS',
      permissionsReport: async () => 'PERMISSIONS',
      memoryReport: async () => 'MEMORY',
      costReport: async (id) => `COST ${id}`,
      runAgent: async (input) => {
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
        await input.onEvent?.({ type: 'assistant_text', content: 'checking auth ' });
        await input.onEvent?.({ type: 'final', summary: 'done' });
        return { sessionId: 's_run', summary: 'done', events: [] };
      },
    });

    await workbench.run();

    const rendered = output.join('');
    expect(rendered).toContain('Astra Dashboard');
    expect(rendered).toContain('Timeline');
    expect(rendered).toContain('user: fix login');
    expect(rendered).not.toContain('event: context 10/100 tokens');
    expect(rendered).toContain('assistant: checking auth');
    expect(rendered).toContain('Command Palette');
  });
});
