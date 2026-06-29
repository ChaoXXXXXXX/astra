export type TuiCommandGroup = 'Workbench' | 'Sessions' | 'Panels' | 'Agent';

export interface TuiCommandCatalogEntry {
  name: string;
  args?: string;
  group: TuiCommandGroup;
  description: string;
}

const commands: TuiCommandCatalogEntry[] = [
  { name: '/dashboard', group: 'Workbench', description: 'Show workbench overview' },
  { name: '/timeline', group: 'Workbench', description: 'Show recent message and event history' },
  { name: '/palette', group: 'Workbench', description: 'Open command palette' },
  { name: '/help', group: 'Workbench', description: 'Open command palette' },
  { name: '/clear', group: 'Workbench', description: 'Clear the terminal surface and start a fresh session' },
  { name: '/stop', group: 'Workbench', description: 'Stop the currently running agent turn' },
  { name: '/undo', group: 'Workbench', description: 'Restore the latest workspace checkpoint' },
  { name: '/add-dir', args: '<path>', group: 'Workbench', description: 'Add another folder to the current workspace' },
  { name: '/workspace', args: '[list]', group: 'Workbench', description: 'Show workspace folders' },
  { name: '/exit', group: 'Workbench', description: 'Exit the workbench' },
  { name: '/sessions', args: '[clean|keep|rm|rename]', group: 'Sessions', description: 'List and manage local sessions' },
  { name: '/resume', args: '<id>', group: 'Sessions', description: 'Attach a recovered session' },
  { name: '/rename', args: '<name>', group: 'Sessions', description: 'Rename the current session' },
  { name: '/trace', args: '[id]', group: 'Sessions', description: 'Show session trace' },
  { name: '/cost', args: '[id]', group: 'Sessions', description: 'Show usage and estimated cost' },
  { name: '/status', group: 'Panels', description: 'Workspace and runtime status' },
  { name: '/context', args: '<task>', group: 'Panels', description: 'Inspect selected context' },
  { name: '/mcp', group: 'Panels', description: 'MCP servers and tools' },
  { name: '/plugins', group: 'Panels', description: 'Local plugins' },
  { name: '/models', group: 'Panels', description: 'Configured models' },
  { name: '/tasks', group: 'Panels', description: 'Background tasks and subagents' },
  { name: '/agents', args: '[profiles|run|show|compare|cancel]', group: 'Panels', description: 'Parallel subagent teams and task status' },
  { name: '/checkpoints', args: '[show|diff|restore] [id]', group: 'Panels', description: 'Workspace checkpoints and restore points' },
  { name: '/sandbox', args: '[enable|disable|status|verify]', group: 'Panels', description: 'Docker sandbox status, verification, and controls' },
  { name: '/permissions', group: 'Panels', description: 'Permission rules' },
  { name: '/memory', group: 'Panels', description: 'Scoped memory' },
  { name: '/plan', args: '<task>', group: 'Agent', description: 'Ask for an implementation plan' },
  { name: '/act', args: '[task]', group: 'Agent', description: 'Execute a task or the last plan' },
  { name: '/test', group: 'Agent', description: 'Run tests and analyze failures' },
  { name: '/review', group: 'Agent', description: 'Review current changes' },
];

const subcommands: Record<string, string[]> = {
  '/agents': ['profiles', 'run', 'show', 'compare', 'cancel'],
  '/checkpoints': ['show', 'diff', 'restore'],
  '/permissions': ['allow', 'deny', 'clear', 'trust', 'safe', 'mode'],
  '/sandbox': ['enable', 'disable', 'status', 'verify'],
  '/sessions': ['clean', 'keep', 'rename', 'rm'],
  '/undo': ['preview'],
  '/workspace': ['list'],
};

const argumentCompletions: Record<string, string[]> = {
  '/permissions allow': ['apply_patch', 'delete_file', 'run_command', 'run_tests', 'write_file'],
  '/permissions deny': ['apply_patch', 'delete_file', 'run_command', 'run_tests', 'write_file'],
  '/permissions mode': ['ask', 'accept-edits', 'auto-sandbox', 'yolo'],
};

export function listTuiCommands(): TuiCommandCatalogEntry[] {
  return [...commands];
}

export function completeTuiCommand(line: string): string[] {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('/')) return [];
  const tokens = trimmed.split(/\s+/);
  const firstToken = tokens[0] ?? '';
  const commandPath = tokens.slice(0, -1).join(' ');
  if (!trimmed.endsWith(' ') && tokens.length === 1 && subcommands[firstToken]) {
    return [firstToken, ...subcommands[firstToken].map((subcommand) => `${firstToken} ${subcommand}`)];
  }
  if (!trimmed.endsWith(' ') && argumentCompletions[commandPath]) {
    const prefix = tokens.at(-1) ?? '';
    return argumentCompletions[commandPath]
      .filter((argument) => argument.startsWith(prefix))
      .map((argument) => `${commandPath} ${argument}`);
  }
  if ((trimmed.endsWith(' ') || tokens.length > 1) && subcommands[firstToken]) {
    const prefix = trimmed.endsWith(' ') ? '' : tokens[1] ?? '';
    return subcommands[firstToken]
      .filter((subcommand) => subcommand.startsWith(prefix))
      .map((subcommand) => `${firstToken} ${subcommand}`)
      .sort();
  }
  return commands
    .map((command) => command.name)
    .filter((name) => name.startsWith(firstToken))
    .sort();
}

export function tuiReadlineCompleter(line: string): [string[], string] {
  const completions = completeTuiCommand(line);
  const token = line.trimStart().split(/\s+/, 1)[0] || line;
  return [completions, token];
}
