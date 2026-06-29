import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { SystemPromptBuilder } from '../src/agent/SystemPromptBuilder.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import { MemoryManager } from '../src/memory/MemoryManager.js';
import { MockAdapter } from '../src/model/MockAdapter.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempMemoryWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-memory-'));
  await mkdir(path.join(workspace, '.vibe'), { recursive: true });
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
  await writeFile(path.join(workspace, 'auth.ts'), 'export function login() { return "ok"; }\n');
  await writeFile(
    path.join(workspace, '.vibe/VIBE.md'),
    '# Project Memory\n\nUse service classes for auth behavior.\n',
  );
  await writeFile(
    path.join(workspace, '.vibe/learned-memory.jsonl'),
    [
      JSON.stringify({
        type: 'command',
        content: 'Project test command is npm test',
        confidence: 0.95,
        source: 'successful_verification',
        ts: '2026-01-01T00:00:00.000Z',
      }),
      JSON.stringify({
        type: 'convention',
        content: 'Prefer explicit auth error names',
        confidence: 0.85,
        source: 's_previous',
        ts: '2026-01-02T00:00:00.000Z',
      }),
      '',
    ].join('\n'),
  );
  return workspace;
}

describe('stage 6 memory integration', () => {
  test('MemoryManager loads project memory and learned memory entries', async () => {
    const workspaceRoot = await tempMemoryWorkspace();
    const context = await new MemoryManager(workspaceRoot).loadContext();

    expect(context.projectMemory).toContain('Use service classes');
    expect(context.learnedMemory.map((entry) => entry.content)).toEqual(
      expect.arrayContaining(['Project test command is npm test', 'Prefer explicit auth error names']),
    );
  });

  test('ContextBuilder and SystemPromptBuilder include loaded memory', async () => {
    const workspaceRoot = await tempMemoryWorkspace();
    const context = await new ContextBuilder(new Workspace(workspaceRoot)).build({
      task: 'fix auth login',
      mode: 'plan',
    });
    const prompt = new SystemPromptBuilder().build(context);

    expect(context.memory.projectMemory).toContain('Use service classes');
    expect(context.memory.learnedMemory.map((entry) => entry.content)).toContain('Prefer explicit auth error names');
    expect(prompt).toContain('## Memory');
    expect(prompt).toContain('Use service classes');
    expect(prompt).toContain('Prefer explicit auth error names');
  });

  test('AgentRunner records memory proposals after verification without writing them automatically', async () => {
    const workspaceRoot = await tempMemoryWorkspace();
    await writeFile(path.join(workspaceRoot, '.vibe/learned-memory.jsonl'), '');
    const runner = new AgentRunner({
      workspace: new Workspace(workspaceRoot),
      model: MockAdapter.forToolLoop([
        { id: 'tool_1', name: 'write_file', input: { path: 'generated.ts', content: 'export const generated = true;\n' } },
      ]),
    });

    const result = await runner.run({ task: 'create generated file', mode: 'act' });
    const memoryEvent = result.events.find((event) => event.type === 'memory_proposal');
    const learnedMemory = await readFile(path.join(workspaceRoot, '.vibe/learned-memory.jsonl'), 'utf8');

    expect(memoryEvent?.proposals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'command', content: 'Project test command is npm test' }),
      ]),
    );
    expect(learnedMemory).toBe('');
  });
});
