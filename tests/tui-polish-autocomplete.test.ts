import { describe, expect, test } from 'vitest';
import { completeTuiCommand, listTuiCommands } from '../src/cli/tui/TuiCommandCatalog.js';
import { compactTimelineText, completeInkInput, parseSubagentProfileNames, previewInkCompletions } from '../src/cli/tui/ink/InkTuiModel.js';
import { createTuiTheme } from '../src/cli/tui/TuiTheme.js';
import { renderCommandPalette } from '../src/cli/tui/components/CommandPaletteComponent.js';
import { renderDashboard } from '../src/cli/tui/components/DashboardComponent.js';

describe('TUI polish and autocomplete', () => {
  test('command catalog powers slash command autocomplete', () => {
    expect(listTuiCommands().map((command) => command.name)).toEqual(
      expect.arrayContaining(['/dashboard', '/timeline', '/palette', '/permissions', '/sandbox', '/memory', '/stop', '/undo', '/plan']),
    );

    expect(completeTuiCommand('/add')).toEqual(['/add-dir']);
    expect(completeTuiCommand('/work')).toEqual(['/workspace']);
    expect(completeTuiCommand('/workspace l')).toEqual(['/workspace list']);
    expect(completeTuiCommand('/p')).toEqual(expect.arrayContaining(['/palette', '/permissions', '/plugins', '/plan']));
    expect(completeTuiCommand('/perm')).toEqual(['/permissions']);
    expect(completeTuiCommand('/sand')).toEqual(['/sandbox']);
    expect(completeTuiCommand('/sandbox v')).toEqual(['/sandbox verify']);
    expect(completeTuiCommand('/sandbox e')).toEqual(['/sandbox enable']);
    expect(completeTuiCommand('/permissions tr')).toEqual(['/permissions trust']);
    expect(completeTuiCommand('/permissions mode y')).toEqual(['/permissions mode yolo']);
    expect(completeTuiCommand('/permissions mode a')).toEqual(['/permissions mode ask', '/permissions mode accept-edits', '/permissions mode auto-sandbox']);
    expect(completeTuiCommand('/permissions allow wr')).toEqual(['/permissions allow write_file']);
    expect(completeTuiCommand('/agents c')).toEqual(['/agents cancel', '/agents compare']);
    expect(completeTuiCommand('/sto')).toEqual(['/stop']);
    expect(completeTuiCommand('/un')).toEqual(['/undo']);
    expect(completeTuiCommand('fix login')).toEqual([]);
  });

  test('command palette renders grouped descriptions from the shared catalog', () => {
    const palette = renderCommandPalette({ color: false });

    expect(palette).toContain('Command Palette');
    expect(palette).toContain('/dashboard');
    expect(palette).toContain('Show workbench overview');
    expect(palette).toContain('/permissions');
    expect(palette).toContain('Permission rules');
  });

  test('Ink autocomplete completes project subagent names in agents run commands', () => {
    const report = [
      'Subagent Profiles',
      'Name\tSource\tMode\tTools\tInstruction',
      'ExploreAgent\tbuiltin\tplan\tread-only\tExplore the repository.',
      'ReviewAgent\tbuiltin\tplan\tread-only\tReview changes.',
      'SecurityAgent\tproject\tplan\tgrep\tSecurity review.',
    ].join('\n');
    const names = parseSubagentProfileNames(report);

    expect(names).toEqual(['ExploreAgent', 'ReviewAgent', 'SecurityAgent']);
    expect(previewInkCompletions('/agents run --agents S', { subagentNames: names })).toEqual(['SecurityAgent']);
    expect(completeInkInput('/agents run --agents S', 0, { subagentNames: names })).toMatchObject({
      line: '/agents run --agents SecurityAgent ',
      selected: 'SecurityAgent',
    });
    expect(completeInkInput('/agents run --agents ExploreAgent,S', 0, { subagentNames: names })).toMatchObject({
      line: '/agents run --agents ExploreAgent,SecurityAgent ',
      selected: 'SecurityAgent',
    });
    expect(previewInkCompletions('@S', { subagentNames: names })).toEqual(['@SecurityAgent']);
    expect(completeInkInput('@S', 0, { subagentNames: names })).toMatchObject({
      line: '@SecurityAgent ',
      selected: '@SecurityAgent',
    });
    expect(previewInkCompletions('@src', { filePaths: ['src/app.ts', 'README.md'] })).toEqual(['@src/app.ts']);
    expect(previewInkCompletions('@back', { filePaths: ['backend/', 'backend/src/', 'backend/src/app.ts'] })).toEqual(['@backend/', '@backend/src/', '@backend/src/app.ts']);
    expect(completeInkInput('inspect @src/a', 0, { filePaths: ['src/app.ts', 'src/auth.ts'] })).toMatchObject({
      line: 'inspect @src/app.ts ',
      selected: '@src/app.ts',
    });
  });

  test('dashboard uses an Astra compact shell style without requiring color', () => {
    const dashboard = renderDashboard({
      color: false,
      snapshot: {
        workspace: '/tmp/demo',
        provider: 'mock',
        model: 'scripted',
        sandbox: 'disabled',
        sessions: 2,
        mcpServers: 1,
        plugins: 1,
      },
      activePanel: 'dashboard',
      timelineSize: 0,
    });

    expect(dashboard).toContain('Astra');
    expect(dashboard).toContain('mock/scripted');
    expect(dashboard).toContain('sandbox disabled');
    expect(dashboard).toContain('Tab completes slash commands');
  });

  test('theme can emit ANSI styling when color is enabled', () => {
    const theme = createTuiTheme({ color: true });
    const rendered = theme.accent('Astra');

    expect(rendered).toContain('\u001b[');
    expect(rendered).toContain('Astra');
  });

  test('assistant timeline text renders streamed Chinese without artificial token spaces', () => {
    expect(compactTimelineText({ role: 'assistant', text: '你 好 ！ 我 是 A stra ， 可 以 使 用 p npm。' })).toBe(
      '你好！我是 Astra，可以使用 pnpm。',
    );
  });
});
