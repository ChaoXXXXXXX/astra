import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import { MemoryManager } from '../src/memory/MemoryManager.js';
import { MockAdapter } from '../src/model/MockAdapter.js';
import { SkillLoader } from '../src/skills/SkillLoader.js';
import { loadCustomTools } from '../src/tools/custom/index.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-agent-'));
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
  await writeFile(path.join(workspace, 'auth.ts'), 'export function login(name?: string) { return name!.trim(); }\n');
  await mkdir(path.join(workspace, '.vibe/skills/debug'), { recursive: true });
  await writeFile(
    path.join(workspace, '.vibe/skills/debug/SKILL.md'),
    [
      '---',
      'name: debug',
      'description: Debug failing tests and runtime errors.',
      'tools:',
      '  - grep',
      '---',
      '# Debug',
      'Inspect failures before editing.',
      '',
    ].join('\n'),
  );
  await mkdir(path.join(workspace, '.vibe/tools'), { recursive: true });
  await writeFile(
    path.join(workspace, '.vibe/tools.yaml'),
    [
      'tools:',
      '  - name: echo_issue',
      '    type: shell',
      '    description: Echo an issue id.',
      '    permission: auto',
      '    readOnly: true',
      '    command: node -e "console.log(process.env.ISSUE_ID)"',
      '    env:',
      '      ISSUE_ID: "{{id}}"',
      '    inputSchema:',
      '      type: object',
      '      properties:',
      '        id:',
      '          type: string',
      '      required: [id]',
      '',
    ].join('\n'),
  );
  return workspace;
}

describe('agent runtime and extension systems', () => {
  test('ContextBuilder creates a bounded repo map with test command detection', async () => {
    const workspaceRoot = await tempWorkspace();
    const context = await new ContextBuilder(new Workspace(workspaceRoot)).build({
      task: 'fix login bug',
      mode: 'plan',
    });

    expect(context.repoMap).toContain('Project type: Node');
    expect(context.repoMap).toContain('Test command: npm test');
    expect(context.files).toContain('auth.ts');
  });

  test('SkillLoader parses frontmatter and matches slash commands', async () => {
    const workspaceRoot = await tempWorkspace();
    const loader = new SkillLoader(workspaceRoot);

    const skills = await loader.loadAll();
    expect(skills[0].name).toBe('debug');
    expect(loader.match('/debug failing test', skills).map((skill) => skill.name)).toContain('debug');
  });

  test('MemoryManager proposes learned memory and writes only when confirmed', async () => {
    const workspaceRoot = await tempWorkspace();
    const manager = new MemoryManager(workspaceRoot);

    const proposals = manager.propose({
      verificationCommand: 'npm test',
      conventions: ['Keep controller logic thin'],
      sessionId: 's_test',
    });
    expect(proposals).toHaveLength(2);

    await manager.writeConfirmed(proposals);
    const raw = await readFile(path.join(workspaceRoot, '.vibe/learned-memory.jsonl'), 'utf8');
    expect(raw).toContain('npm test');
    expect(raw).toContain('Keep controller logic thin');
  });

  test('custom shell tools load into the same registry and execute with schema validation', async () => {
    const workspaceRoot = await tempWorkspace();
    const workspace = new Workspace(workspaceRoot);
    const registry = createBuiltinToolRegistry(workspace);
    await loadCustomTools(workspace, registry);
    const executor = new ToolExecutor(registry);

    const result = await executor.execute('echo_issue', { id: '123' }, { workspace });
    expect(result.content.trim()).toBe('123');
  });

  test('AgentRunner completes a mock tool-calling loop and records traceable events', async () => {
    const workspaceRoot = await tempWorkspace();
    const runner = new AgentRunner({
      workspace: new Workspace(workspaceRoot),
      model: MockAdapter.forToolLoop([
        { id: 'tool_1', name: 'grep', input: { pattern: 'login', pathGlob: '**/*.ts' } },
      ]),
    });

    const result = await runner.run({ task: 'inspect login', mode: 'plan' });

    expect(result.summary).toContain('Mock agent completed');
    expect(result.sessionId).toMatch(/^s_/);
    expect(result.events.map((event) => event.type)).toEqual(
      expect.arrayContaining(['session_start', 'user', 'assistant_text', 'tool_call', 'tool_result', 'final']),
    );
  });
});
