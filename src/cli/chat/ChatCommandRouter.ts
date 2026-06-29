import type { SessionMode } from '../../session/Session.js';
import { parseSlashCommand } from '../slash/parser.js';

export interface ChatCompletionOptions {
  subagentNames?: string[];
}

export interface ChatCommand {
  mode: SessionMode;
  task: string;
  command: string;
  exits?: boolean;
}

const commandDefaults: Record<string, { mode: SessionMode; task: string }> = {
  plan: { mode: 'plan', task: '' },
  act: { mode: 'act', task: '' },
  debug: { mode: 'act', task: 'Debug the provided failure or current project issue.' },
  review: { mode: 'plan', task: 'Review the current git diff for bugs, regressions, and missing tests.' },
  test: { mode: 'act', task: 'Run tests and analyze failures.' },
  commit: { mode: 'act', task: 'Generate a commit message for the current diff.' },
};

const chatSlashCommands = [...Object.keys(commandDefaults).map((name) => `/${name}`), '/exit', '/quit', '/undo'].sort();

export function commandFromInput(input: string, lastPlanTask?: string): ChatCommand {
  const trimmed = input.trim();
  if (trimmed === '/exit' || trimmed === '/quit') return { mode: 'chat', task: '', command: 'exit', exits: true };
  if (trimmed === '/undo') return { mode: 'chat', task: '', command: 'undo' };
  const slash = parseSlashCommand(trimmed);
  if (slash?.name === 'undo') return { mode: 'chat', task: slash.args, command: 'undo' };
  if (!slash) return { mode: 'act', task: trimmed, command: 'prompt' };
  const defaults = commandDefaults[slash.name];
  if (!defaults) return { mode: 'act', task: trimmed, command: slash.name };
  const task = slash.args || (slash.name === 'act' ? lastPlanTask : defaults.task);
  return { mode: defaults.mode, task: task || defaults.task, command: slash.name };
}

export function completeChatInput(input: string, options: ChatCompletionOptions = {}): string[] {
  const leading = input.match(/^\s*/)?.[0] ?? '';
  const trimmed = input.trimStart();
  if (!trimmed || /\s/.test(trimmed)) return [];
  if (trimmed.startsWith('/')) {
    return chatSlashCommands.filter((command) => command.startsWith(trimmed)).map((command) => `${leading}${command} `);
  }
  if (/^@[A-Za-z0-9_-]*$/.test(trimmed)) {
    const prefix = trimmed.slice(1);
    return [...new Set(options.subagentNames ?? [])]
      .sort()
      .filter((name) => name.startsWith(prefix))
      .map((name) => `${leading}@${name} `);
  }
  return [];
}
