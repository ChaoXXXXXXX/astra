import type { SessionMode } from '../../session/Session.js';
import type { SubagentName } from '../../agent/SubagentRunner.js';
import { parseSubagentMention } from '../../agent/SubagentMention.js';
import { commandFromInput } from '../chat/ChatCommandRouter.js';
import { parseSlashCommand } from '../slash/parser.js';
import { listTuiCommands } from './TuiCommandCatalog.js';

export type TuiControlCommand =
  | 'help'
  | 'dashboard'
  | 'timeline'
  | 'palette'
  | 'workspace'
  | 'add-dir'
  | 'status'
  | 'sessions'
  | 'resume'
  | 'rename'
  | 'trace'
  | 'context'
  | 'mcp'
  | 'plugins'
  | 'models'
  | 'tasks'
  | 'agents'
  | 'checkpoints'
  | 'sandbox'
  | 'permissions'
  | 'memory'
  | 'cost'
  | 'clear'
  | 'stop'
  | 'undo'
  | 'exit';

export type ParsedTuiInput =
  | { kind: 'empty'; raw: string }
  | { kind: 'control'; command: TuiControlCommand; args: string[]; raw: string; exits?: true }
  | { kind: 'agent_mention'; agents: SubagentName[]; task: string; raw: string }
  | { kind: 'agent'; command: string; mode: SessionMode; task: string; raw: string };

const controls = new Set<string>([
  ...listTuiCommands()
    .filter((command) => command.group !== 'Agent')
    .map((command) => command.name.slice(1)),
  'quit',
]);

export function parseTuiInput(input: string, lastPlanTask?: string): ParsedTuiInput {
  const raw = input.trim();
  if (!raw) return { kind: 'empty', raw };

  const slash = parseSlashCommand(raw);
  if (slash && controls.has(slash.name)) {
    const command = slash.name === 'quit' ? 'exit' : (slash.name as TuiControlCommand);
    return {
      kind: 'control',
      command,
      args: parseControlArgs(command, slash.args),
      raw,
      ...(command === 'exit' ? { exits: true as const } : {}),
    };
  }

  const mention = parseSubagentMention(raw);
  if (mention) {
    return {
      kind: 'agent_mention',
      agents: mention.agents,
      task: mention.task,
      raw,
    };
  }

  const chat = commandFromInput(raw, lastPlanTask);
  if (chat.exits) return { kind: 'control', command: 'exit', args: [], raw, exits: true };
  return {
    kind: 'agent',
    command: chat.command,
    mode: chat.mode,
    task: chat.task,
    raw,
  };
}

function parseControlArgs(command: TuiControlCommand, args: string): string[] {
  const trimmed = args.trim();
  if (!trimmed) return [];
  if (command === 'context' || command === 'add-dir') return [trimmed];
  return trimmed.split(/\s+/);
}
