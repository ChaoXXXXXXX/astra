import { validSubagentName } from './SubagentRegistry.js';
import type { SubagentName } from './SubagentRunner.js';

export interface SubagentMention {
  agents: SubagentName[];
  task: string;
}

export function parseSubagentMention(input: string): SubagentMention | undefined {
  const trimmed = input.trim();
  if (!trimmed.startsWith('@')) return undefined;
  const [mention, ...taskParts] = trimmed.split(/\s+/);
  const task = taskParts.join(' ').trim();
  if (!task) return undefined;
  const agents = mention
    .slice(1)
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  if (agents.length === 0) return undefined;
  for (const agent of agents) {
    if (!validSubagentName(agent)) throw new Error(`Invalid subagent mention: ${agent}`);
  }
  return { agents: agents as SubagentName[], task };
}
