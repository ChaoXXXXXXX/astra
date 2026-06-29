import type { SubagentName } from '../../agent/SubagentRunner.js';
import { validSubagentName } from '../../agent/SubagentRegistry.js';

export function parseAgentsRunArgs(args: string[]): { task: string; agents?: SubagentName[] } {
  const rest = [...args];
  let agents: SubagentName[] | undefined;
  const taskParts: string[] = [];
  while (rest.length > 0) {
    const part = rest.shift()!;
    if (part === '--agents') {
      const value = rest.shift();
      if (!value) throw new Error('Usage: /agents run --agents ExploreAgent,ReviewAgent <task>');
      agents = parseSubagentList(value);
      continue;
    }
    if (part.startsWith('--agents=')) {
      agents = parseSubagentList(part.slice('--agents='.length));
      continue;
    }
    taskParts.push(part);
  }
  return { task: taskParts.join(' ').trim(), agents };
}

function parseSubagentList(value: string): SubagentName[] {
  const names = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const name of names) {
    if (!validSubagentName(name)) throw new Error(`Invalid subagent name: ${name}`);
  }
  return names as SubagentName[];
}
