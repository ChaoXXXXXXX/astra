import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { SystemPromptBuilder } from '../src/agent/SystemPromptBuilder.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import { HookRunner } from '../src/hooks/HookRunner.js';
import { MockAdapter } from '../src/model/MockAdapter.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempHookWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-hooks-stage-'));
  await mkdir(path.join(workspace, '.vibe'), { recursive: true });
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
  await writeFile(path.join(workspace, 'target.txt'), 'before\n');
  return workspace;
}

describe('stage 8 hook lifecycle integration', () => {
  test('ToolExecutor applies PreToolUse modify_input and emits PostToolUse hook events', async () => {
    const workspaceRoot = await tempHookWorkspace();
    await writeFile(
      path.join(workspaceRoot, '.vibe/hooks.yaml'),
      [
        'hooks:',
        '  PreToolUse:',
        '    - matcher: write_file',
        '      type: inline',
        '      decision: modify_input',
        '      toolInput:',
        '        path: hooked.txt',
        '        content: "changed by hook\\n"',
        '  PostToolUse:',
        '    - matcher: write_file',
        '      type: inline',
        '      decision: allow',
        '      message: write completed',
        '',
      ].join('\n'),
    );
    const events: Array<Record<string, unknown>> = [];
    const workspace = new Workspace(workspaceRoot);
    const executor = new ToolExecutor(createBuiltinToolRegistry(workspace), {
      hookRunner: new HookRunner(workspaceRoot),
      hookEventSink: async (event) => {
        events.push(event);
      },
    });

    const result = await executor.execute('write_file', { path: 'original.txt', content: 'original\n' }, { workspace });

    expect(result.isError).toBeFalsy();
    await expect(readFile(path.join(workspaceRoot, 'hooked.txt'), 'utf8')).resolves.toBe('changed by hook\n');
    await expect(readFile(path.join(workspaceRoot, 'original.txt'), 'utf8')).rejects.toThrow();
    expect(events.map((event) => `${event.event}:${event.decision}`)).toEqual(
      expect.arrayContaining(['PreToolUse:modify_input', 'PostToolUse:allow']),
    );
  });

  test('ToolExecutor lets PreCommand deny a run_command before the shell executes', async () => {
    const workspaceRoot = await tempHookWorkspace();
    await writeFile(
      path.join(workspaceRoot, '.vibe/hooks.yaml'),
      [
        'hooks:',
        '  PreCommand:',
        '    - matcher: ".*touch blocked.*"',
        '      type: inline',
        '      decision: deny',
        '      message: command blocked by hook',
        '',
      ].join('\n'),
    );
    const workspace = new Workspace(workspaceRoot);
    const executor = new ToolExecutor(createBuiltinToolRegistry(workspace), {
      hookRunner: new HookRunner(workspaceRoot),
    });

    const result = await executor.execute('run_command', { command: 'touch blocked.txt' }, { workspace });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('command blocked by hook');
    await expect(readFile(path.join(workspaceRoot, 'blocked.txt'), 'utf8')).rejects.toThrow();
  });

  test('ContextBuilder includes append_context returned by UserPromptSubmit hooks', async () => {
    const workspaceRoot = await tempHookWorkspace();
    await writeFile(
      path.join(workspaceRoot, '.vibe/hooks.yaml'),
      [
        'hooks:',
        '  UserPromptSubmit:',
        '    - type: inline',
        '      decision: append_context',
        '      context: "Hook context: release freeze on Fridays."',
        '',
      ].join('\n'),
    );

    const context = await new ContextBuilder(new Workspace(workspaceRoot), {
      hookRunner: new HookRunner(workspaceRoot),
    }).build({ task: 'inspect release process', mode: 'plan' });
    const prompt = new SystemPromptBuilder().build(context);

    expect(context.hookContext).toContain('release freeze');
    expect(prompt).toContain('## Hook Context');
    expect(prompt).toContain('release freeze');
  });

  test('AgentRunner runs MemoryProposal hooks before recording memory proposals', async () => {
    const workspaceRoot = await tempHookWorkspace();
    await writeFile(
      path.join(workspaceRoot, '.vibe/hooks.yaml'),
      [
        'hooks:',
        '  MemoryProposal:',
        '    - type: inline',
        '      decision: deny',
        '      message: memory proposals disabled',
        '',
      ].join('\n'),
    );
    const result = await new AgentRunner({
      workspace: new Workspace(workspaceRoot),
      model: MockAdapter.forToolLoop([
        { id: 'tool_1', name: 'write_file', input: { path: 'generated.ts', content: 'export const ok = true;\n' } },
      ]),
      hookRunner: new HookRunner(workspaceRoot),
    }).run({ task: 'create generated file', mode: 'act' });

    expect(result.events.map((event) => event.type)).not.toContain('memory_proposal');
    expect(result.events.find((event) => event.type === 'hook_event' && event.event === 'MemoryProposal')).toMatchObject({
      decision: 'deny',
    });
  });
});
