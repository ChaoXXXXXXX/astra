import { describe, expect, test } from 'vitest';
import * as inkModel from '../src/cli/tui/ink/InkTuiModel.js';
import {
  buildDashboardPanel,
  buildInkHeader,
  adjustTimelineScrollOffset,
  clampTimelineScrollOffset,
  compactTimelineText,
  completeInkInput,
  calculateBottomBarRows,
  calculateInkLayout,
  disableMouseTrackingSequence,
  enableMouseTrackingSequence,
  formatActiveTaskTitle,
  formatInkHeaderLines,
  formatTaskSummary,
  calculateInputCursorPosition,
  calculateTimelineContentRows,
  nextPermissionMode,
  formatThinkingStatus,
  parseSgrMouseWheel,
  parseTaskSummary,
  renderTimelineViewportLines,
  shouldCyclePermissionMode,
  timelineBodyJustify,
  visibleTimelineWindow,
  shouldAutoRefreshPanel,
} from '../src/cli/tui/ink/InkTuiModel.js';
import { approvalDecisionFromKey, renderApprovalLines } from '../src/cli/tui/ink/InkApprovalModel.js';
import { shouldUseInkTui } from '../src/cli/tui/ink/runInkTui.js';
import { parseAgentsRunArgs } from '../src/cli/tui/TuiAgentCommands.js';

describe('Ink fullscreen TUI', () => {
  test('builds an Astra header from the shared snapshot', () => {
    const header = buildInkHeader(
      {
        workspace: '/tmp/vibeCoder',
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
        sandbox: 'enabled',
        sessions: 3,
        mcpServers: 2,
        plugins: 1,
      },
      '0.1.0',
    );

    expect(header.name).toBe('Astra');
    expect(header.version).toBe('0.1.0');
    expect(header.modelLine).toContain('deepseek/deepseek-v4-pro');
    expect(header.modelLine).toContain('API Usage Billing');
    expect(header.capabilityLine).toContain('MCP 2');
    expect(header.capabilityLine).toContain('plugins 1');
    expect(formatInkHeaderLines(header)).toEqual([
      'Astra v0.1.0  /tmp/vibeCoder . deepseek/deepseek-v4-pro . API Usage Billing',
      'sandbox enabled . sessions 3 . MCP 2 . plugins 1',
    ]);
  });

  test('dashboard puts continuation and high-value controls in the first viewport', () => {
    const panel = buildDashboardPanel(
      {
        workspace: '/tmp/vibeCoder',
        provider: 'openaiCompat',
        model: 'deepseek-v4-pro',
        sandbox: 'disabled',
        sessions: 4,
        mcpServers: 2,
        plugins: 3,
        activeSessionId: 's_active',
      },
      'dashboard',
      7,
    );

    expect(panel.body).toContain('Continue: /resume s_active');
    expect(panel.body).toContain('Undo: /undo preview, /undo');
    expect(panel.body).toContain('Stop: /stop or Ctrl+C');
    expect(panel.body).toContain('Sandbox: /sandbox enable');
    expect(panel.body).toContain('Recent activity: 7');
  });

  test('keeps slash command completion available in the fullscreen input', () => {
    const completed = completeInkInput('/perm');

    expect(completed.line).toBe('/permissions ');
    expect(completed.completions).toEqual(['/permissions']);
    expect(completeInkInput('/sandbox v')).toMatchObject({ line: '/sandbox verify ', selected: '/sandbox verify' });
  });

  test('builds Claude-style slash command menu and input chrome models', () => {
    const model = inkModel as typeof inkModel & {
      buildSlashCommandMenu?: (line: string, limit?: number, selectedIndex?: number) => Array<{ command: string; description: string; selected: boolean }>;
      buildInlineCompletionMenu?: (
        line: string,
        options: { subagentNames?: string[]; filePaths?: string[] },
        limit?: number,
        selectedIndex?: number,
      ) => Array<{ value: string; selected: boolean }>;
      resolveInkEnterAction?: (
        line: string,
        selectedIndex?: number,
        options?: { subagentNames?: string[]; filePaths?: string[] },
      ) => { action: 'accept' | 'submit'; line: string; selected?: string };
      shouldArrowKeyScrollTimeline?: (input: { input: string; menuItems: number; totalTimelineLines: number; timelineLimit: number }) => boolean;
      buildInputRule?: (width: number) => string;
      formatPermissionStatus?: (snapshot: { sandbox: string; permissionMode?: 'ask' | 'accept-edits' | 'auto-sandbox' | 'yolo' }) => string;
    };

    expect(model.buildSlashCommandMenu?.('/p', 3)).toEqual([
      { command: '/palette', description: 'Open command palette', selected: true },
      { command: '/permissions', description: 'Permission rules', selected: false },
      { command: '/plan', description: 'Ask for an implementation plan', selected: false },
    ]);
    expect(model.buildSlashCommandMenu?.('/', 4, 2)).toEqual([
      { command: '/act', description: 'Execute a task or the last plan', selected: false },
      { command: '/add-dir', description: 'Add another folder to the current workspace', selected: false },
      { command: '/agents', description: 'Parallel subagent teams and task status', selected: true },
      { command: '/checkpoints', description: 'Workspace checkpoints and restore points', selected: false },
    ]);
    expect(model.buildSlashCommandMenu?.('hello', 3)).toEqual([]);
    expect(model.buildInputRule?.(8)).toBe('--------');
    expect(model.formatPermissionStatus?.({ sandbox: 'disabled', permissionMode: 'accept-edits' })).toBe('accept edits on');
    expect(model.formatPermissionStatus?.({ sandbox: 'enforced', permissionMode: 'auto-sandbox' })).toBe('auto sandbox on');
    expect(model.formatPermissionStatus?.({ sandbox: 'disabled' })).toBe('sandbox disabled');
    expect(model.buildInlineCompletionMenu?.('@', { subagentNames: ['ReviewAgent'], filePaths: ['src/app.ts'] }, 5, 1)).toEqual([
      { value: '@ReviewAgent', selected: false },
      { value: '@src/app.ts', selected: true },
    ]);
    expect(model.buildSlashCommandMenu?.('/sessions', 5, 0)).toEqual([
      { command: '/sessions', description: 'List and manage local sessions', selected: true },
      { command: '/sessions clean', description: 'List and manage local sessions: clean', selected: false },
      { command: '/sessions keep', description: 'List and manage local sessions: keep', selected: false },
      { command: '/sessions rename', description: 'List and manage local sessions: rename', selected: false },
      { command: '/sessions rm', description: 'List and manage local sessions: rm', selected: false },
    ]);
    expect(model.resolveInkEnterAction?.('/s', 1)).toEqual({ action: 'accept', line: '/sessions', selected: '/sessions' });
    expect(model.resolveInkEnterAction?.('/sessions', 0)).toEqual({ action: 'submit', line: '/sessions', selected: '/sessions' });
    expect(model.resolveInkEnterAction?.('/sessions', 1)).toEqual({ action: 'submit', line: '/sessions clean', selected: '/sessions clean' });
    expect(model.resolveInkEnterAction?.('/sandbox v')).toEqual({ action: 'submit', line: '/sandbox verify', selected: '/sandbox verify' });
    expect(model.resolveInkEnterAction?.('inspect /s')).toEqual({ action: 'submit', line: 'inspect /s' });
    expect(model.shouldArrowKeyScrollTimeline?.({ input: '', menuItems: 0, totalTimelineLines: 40, timelineLimit: 10 })).toBe(true);
    expect(model.shouldArrowKeyScrollTimeline?.({ input: '/s', menuItems: 4, totalTimelineLines: 40, timelineLimit: 10 })).toBe(false);
    expect(model.shouldArrowKeyScrollTimeline?.({ input: '', menuItems: 0, totalTimelineLines: 8, timelineLimit: 10 })).toBe(false);
  });

  test('positions the terminal cursor on the input row for IME composition', () => {
    expect(calculateInputCursorPosition({ input: '你好', rows: 45, columns: 146, hasTrailingTaskLine: true })).toEqual({ x: 7, y: 42 });
    expect(calculateInputCursorPosition({ input: '', rows: 45, columns: 146, hasTrailingTaskLine: false })).toEqual({ x: 3, y: 43 });
    expect(calculateInputCursorPosition({ input: 'abcdef', rows: 3, columns: 8, hasTrailingTaskLine: true })).toEqual({ x: 7, y: 0 });
  });

  test('cycles permission mode from Shift+Tab input', () => {
    expect(shouldCyclePermissionMode('\u001b[Z', { tab: true, shift: true })).toBe(true);
    expect(shouldCyclePermissionMode('\t', { tab: true, shift: false })).toBe(false);
    expect(nextPermissionMode('ask')).toBe('accept-edits');
    expect(nextPermissionMode('accept-edits')).toBe('auto-sandbox');
    expect(nextPermissionMode('auto-sandbox')).toBe('yolo');
    expect(nextPermissionMode('yolo')).toBe('ask');
    expect(nextPermissionMode(undefined)).toBe('ask');
  });

  test('formats live and completed thinking time like Claude-style turns', () => {
    expect(formatThinkingStatus(1_000, 1_000)).toBe('Thinking for 1s');
    expect(formatThinkingStatus(1_000, 4_400)).toBe('Thinking for 3s');
    expect(compactTimelineText({ role: 'event', text: 'Thinking for 3s' })).toBe('Thinking for 3s');
    expect(compactTimelineText({ role: 'event', text: 'Thought for 4s, searched 1 time' })).toBe('Thought for 4s, searched 1 time');
  });

  test('uses full-width bottom-aligned timeline layout after agent turns', () => {
    expect(calculateBottomBarRows({ commandMenuItems: 0, inlineCompletionItems: 0, completionItems: 0, isRunning: false, hasTrailingTaskLine: false })).toBe(4);
    expect(calculateBottomBarRows({ commandMenuItems: 0, inlineCompletionItems: 0, completionItems: 0, isRunning: false, hasTrailingTaskLine: true })).toBe(5);
    expect(calculateBottomBarRows({ commandMenuItems: 7, inlineCompletionItems: 0, completionItems: 0, isRunning: false, hasTrailingTaskLine: false })).toBe(14);
    expect(calculateBottomBarRows({ commandMenuItems: 0, inlineCompletionItems: 3, completionItems: 0, isRunning: false, hasTrailingTaskLine: false })).toBe(8);

    expect(calculateInkLayout({ rows: 45, columns: 146, activePanel: 'timeline', bottomRows: 4 })).toEqual({
      timelineLimit: 36,
      panelLimit: 36,
      showRightPanel: false,
      rightPanelWidth: 0,
      timelineWidth: 142,
      columnGap: 0,
    });
    expect(calculateInkLayout({ rows: 45, columns: 146, activePanel: 'dashboard', bottomRows: 4 })).toMatchObject({
      showRightPanel: true,
      rightPanelWidth: 52,
      timelineWidth: 88,
      columnGap: 2,
      timelineLimit: 36,
    });
    expect(calculateInkLayout({ rows: 45, columns: 146, activePanel: 'dashboard', isRunning: true, bottomRows: 4 })).toMatchObject({
      showRightPanel: false,
      rightPanelWidth: 0,
      timelineWidth: 142,
      timelineLimit: 36,
    });
    expect(calculateInkLayout({ rows: 45, columns: 146, activePanel: 'dashboard', bottomRows: 14 })).toMatchObject({
      showRightPanel: true,
      timelineLimit: 26,
    });
    expect(timelineBodyJustify(12, 36)).toBe('flex-start');
    expect(timelineBodyJustify(36, 36)).toBe('flex-start');
    expect(calculateTimelineContentRows({ visibleTimelineLines: 12, timelineLimit: 36, showRightPanel: false })).toBe(14);
    expect(calculateTimelineContentRows({ visibleTimelineLines: 36, timelineLimit: 36, showRightPanel: false })).toBe(38);
    expect(calculateTimelineContentRows({ visibleTimelineLines: 12, timelineLimit: 36, showRightPanel: true })).toBe(38);
  });

  test('summarizes background tasks for the sticky bottom bar', () => {
    const summary = parseTaskSummary(
      [
        'Tasks:',
        'task_1\trunning\tagent\tworker\t2026-06-28T00:00:00.000Z\tImplement fullscreen TUI',
        'task_2\tcomplete\tshell\t-\t2026-06-28T00:00:00.000Z\tRun tests',
        'task_3\tfailed\tworkflow\t-\t2026-06-28T00:00:00.000Z\tPublish report',
      ].join('\n'),
    );

    expect(summary).toEqual({
      total: 3,
      done: 1,
      inProgress: 1,
      open: 1,
      activeTitle: 'Implement fullscreen TUI',
    });
    expect(formatTaskSummary(summary)).toBe('3 tasks (1 done, 1 in progress, 1 open)');

    const multiline = parseTaskSummary(['Tasks:', 'task_1\tcomplete\tagent\tworker\t2026-06-28T00:00:00.000Z\tReview project:', '1. check loop', '2. check sandbox'].join('\n'));
    expect(multiline).toEqual({ total: 1, done: 1, inProgress: 0, open: 0 });
    expect(formatActiveTaskTitle('Implement fullscreen TUI')).toBe('Implement fullscreen TUI');
  });

  test('does not add decorative asterisks to assistant timeline text', () => {
    expect(compactTimelineText({ role: 'assistant', text: 'Done.' })).toBe('Done.');
    expect(compactTimelineText({ role: 'user', text: 'Please fix it.' })).toBe('> Please fix it.');
  });

  test('keeps assistant markdown structure in the timeline viewport', () => {
    const markdown = [
      '## 配置 MCP 服务器',
      '',
      '- 本地服务器',
      '- HTTP/SSE 远程服务器',
      '',
      '```json',
      '{',
      '  "mcpServers": {',
      '    "local": { "command": "node" }',
      '  }',
      '}',
      '```',
    ].join('\n');

    expect(compactTimelineText({ role: 'assistant', text: markdown })).toContain(
      ['配置 MCP 服务器', '', '- 本地服务器', '- HTTP/SSE 远程服务器', '', '```json', '{', '  "mcpServers": {'].join('\n'),
    );
    expect(renderTimelineViewportLines([{ role: 'assistant', text: markdown }], 20, 0, 80).map((line) => line.text)).toEqual([
      '配置 MCP 服务器',
      '',
      '- 本地服务器',
      '- HTTP/SSE 远程服务器',
      '',
      '```json',
      '{',
      '  "mcpServers": {',
      '    "local": { "command": "node" }',
      '  }',
      '}',
      '```',
    ]);
  });

  test('computes a scrollable timeline viewport for older messages', () => {
    const timeline = Array.from({ length: 8 }, (_, index) => ({ role: 'assistant' as const, text: `message ${index + 1}` }));

    expect(visibleTimelineWindow(timeline, 3, 0).map((item) => item.text)).toEqual(['message 6', 'message 7', 'message 8']);
    expect(visibleTimelineWindow(timeline, 3, 2).map((item) => item.text)).toEqual(['message 4', 'message 5', 'message 6']);
    expect(visibleTimelineWindow(timeline, 3, 99).map((item) => item.text)).toEqual(['message 1', 'message 2', 'message 3']);
    expect(clampTimelineScrollOffset(99, timeline.length, 3)).toBe(5);
    expect(clampTimelineScrollOffset(-1, timeline.length, 3)).toBe(0);
  });

  test('renders timeline viewport by wrapped lines instead of message count', () => {
    const lines = renderTimelineViewportLines(
      [
        { role: 'user', text: 'short question' },
        { role: 'assistant', text: 'abcdef ghijkl mnopqr stuvwx' },
      ],
      3,
      0,
      10,
    );

    expect(lines.map((line) => line.text)).toEqual(['ghijkl', 'mnopqr', 'stuvwx']);
    expect(lines).toHaveLength(3);
    expect(
      renderTimelineViewportLines(
        [
          { role: 'user', text: 'short question' },
          { role: 'assistant', text: 'abcdef ghijkl mnopqr stuvwx' },
        ],
        3,
        1,
        10,
      ).map((line) => line.text),
    ).toEqual(['abcdef', 'ghijkl', 'mnopqr']);
  });

  test('wraps wide terminal text before Ink can truncate the right edge', () => {
    expect(renderTimelineViewportLines([{ role: 'assistant', text: '你好你好你好' }], 4, 0, 10).map((line) => line.text)).toEqual([
      '你好你好你',
      '好',
    ]);

    const model = inkModel as typeof inkModel & { renderPanelViewportLines?: (body: string, limit: number, width: number) => string[] };
    expect(model.renderPanelViewportLines?.('路径路径路径', 4, 10)).toEqual(['路径路径路', '径']);
  });

  test('adjusts timeline scroll offset for page and boundary commands', () => {
    expect(adjustTimelineScrollOffset(0, 'page-up', 20, 5)).toBe(5);
    expect(adjustTimelineScrollOffset(5, 'page-up', 20, 5)).toBe(10);
    expect(adjustTimelineScrollOffset(10, 'page-down', 20, 5)).toBe(5);
    expect(adjustTimelineScrollOffset(5, 'bottom', 20, 5)).toBe(0);
    expect(adjustTimelineScrollOffset(0, 'top', 20, 5)).toBe(15);
    expect(adjustTimelineScrollOffset(0, 'wheel-up', 20, 5)).toBe(3);
    expect(adjustTimelineScrollOffset(3, 'wheel-down', 20, 5)).toBe(0);
  });

  test('captures terminal mouse wheel events for in-app timeline scrolling', () => {
    expect(enableMouseTrackingSequence).toBe('\u001b[?1000h\u001b[?1002h\u001b[?1006h\u001b[?1007h');
    expect(disableMouseTrackingSequence).toBe('\u001b[?1000l\u001b[?1002l\u001b[?1006l\u001b[?1007l');
    expect(parseSgrMouseWheel('\u001b[<64;10;5M')).toBe('wheel-up');
    expect(parseSgrMouseWheel('[<64;10;5M')).toBe('wheel-up');
    expect(parseSgrMouseWheel('\u001b[<65;10;5M')).toBe('wheel-down');
    expect(parseSgrMouseWheel('\u001b[<64;10;5m')).toBeUndefined();
    expect(parseSgrMouseWheel('\u001b[5~')).toBeUndefined();
  });

  test('parses touchpad scroll fallbacks from alternate-screen terminals', () => {
    const model = inkModel as typeof inkModel & {
      parseTerminalScrollActions?: (input: string) => string[];
    };

    expect(model.parseTerminalScrollActions?.('\u001b[<64;10;5M\u001b[<64;10;5M')).toEqual(['wheel-up', 'wheel-up']);
    expect(model.parseTerminalScrollActions?.('\u001b[M`*%')).toEqual(['wheel-up']);
    expect(model.parseTerminalScrollActions?.('\u001b[Ma*%')).toEqual(['wheel-down']);
    expect(model.parseTerminalScrollActions?.('\u001b[A\u001b[A')).toEqual(['wheel-up', 'wheel-up']);
    expect(model.parseTerminalScrollActions?.('\u001b[B\u001b[B')).toEqual(['wheel-down', 'wheel-down']);
    expect(model.parseTerminalScrollActions?.('\u001b[A')).toEqual([]);
  });

  test('recognizes non-wheel SGR mouse events so clicks are consumed before text input', () => {
    const model = inkModel as typeof inkModel & {
      isSgrMouseEvent?: (input: string) => boolean;
      parseSgrMouseEvent?: (input: string) => { kind: string; x: number; y: number } | undefined;
      parseSgrMouseEvents?: (input: string) => Array<{ kind: string; x: number; y: number }>;
    };

    expect(model.isSgrMouseEvent?.('\u001b[<0;100;11M')).toBe(true);
    expect(model.isSgrMouseEvent?.('[<0;100;11m')).toBe(true);
    expect(model.isSgrMouseEvent?.('\u001b[5~')).toBe(false);
    expect(model.isSgrMouseEvent?.('hello')).toBe(false);
    expect(model.parseSgrMouseEvent?.('\u001b[<0;100;11M')).toEqual({ kind: 'press', x: 100, y: 11 });
    expect(model.parseSgrMouseEvent?.('\u001b[<32;100;14M')).toEqual({ kind: 'drag', x: 100, y: 14 });
    expect(model.parseSgrMouseEvent?.('\u001b[<0;100;14m')).toEqual({ kind: 'release', x: 100, y: 14 });
    expect(model.parseSgrMouseEvents?.('\u001b[<0;100;11M\u001b[<32;100;14M\u001b[<0;100;14m')).toEqual([
      { kind: 'press', x: 100, y: 11 },
      { kind: 'drag', x: 100, y: 14 },
      { kind: 'release', x: 100, y: 14 },
    ]);
  });

  test('uses Ink only for interactive terminals and keeps readline fallback for automation', () => {
    expect(shouldUseInkTui({ stdin: { isTTY: true }, stdout: { isTTY: true }, ciEnv: undefined })).toBe(true);
    expect(shouldUseInkTui({ stdin: { isTTY: false }, stdout: { isTTY: true }, ciEnv: undefined })).toBe(false);
    expect(shouldUseInkTui({ stdin: { isTTY: true }, stdout: { isTTY: true }, legacyEnv: '1', ciEnv: undefined })).toBe(false);
    expect(shouldUseInkTui({ stdin: { isTTY: true }, stdout: { isTTY: true }, ciEnv: 'true' })).toBe(false);
  });

  test('parses selected subagents and marks live panels for refresh', () => {
    expect(parseAgentsRunArgs(['--agents', 'ExploreAgent,ReviewAgent', 'inspect', 'auth'])).toEqual({
      task: 'inspect auth',
      agents: ['ExploreAgent', 'ReviewAgent'],
    });
    expect(parseAgentsRunArgs(['--agents=TestAgent', 'run', 'tests'])).toEqual({
      task: 'run tests',
      agents: ['TestAgent'],
    });
    expect(parseAgentsRunArgs(['--agents=SecurityAgent,ReviewAgent', 'inspect'])).toEqual({
      task: 'inspect',
      agents: ['SecurityAgent', 'ReviewAgent'],
    });
    expect(parseAgentsRunArgs(['inspect', 'auth'])).toEqual({ task: 'inspect auth', agents: undefined });
    expect(() => parseAgentsRunArgs(['--agents', '../bad', 'inspect'])).toThrow('Invalid subagent name');

    expect(shouldAutoRefreshPanel('agents')).toBe(true);
    expect(shouldAutoRefreshPanel('tasks')).toBe(true);
    expect(shouldAutoRefreshPanel('permissions')).toBe(false);
  });

  test('renders and routes inline approval decisions without readline prompts', () => {
    expect(approvalDecisionFromKey('y')).toEqual({ type: 'allow_once' });
    expect(approvalDecisionFromKey('a')).toEqual({ type: 'allow_always' });
    expect(approvalDecisionFromKey('n')).toEqual({ type: 'deny' });
    expect(approvalDecisionFromKey('d')).toEqual({ type: 'show_diff' });

    const lines = renderApprovalLines(
      {
        tool: 'apply_patch',
        reason: 'edit files',
        affectedFiles: ['README.md'],
        diff: '--- a/README.md',
      },
      true,
    );

    expect(lines.join('\n')).toContain('Tool approval');
    expect(lines.join('\n')).toContain('apply_patch');
    expect(lines.join('\n')).toContain('README.md');
    expect(lines.join('\n')).toContain('--- a/README.md');
  });
});
