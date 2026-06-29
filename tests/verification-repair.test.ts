import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { RepairLoop, summarizeTestFailure } from '../src/agent/RepairLoop.js';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../src/model/ModelAdapter.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempNodeProject() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-repair-'));
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node test.js' } }));
  await writeFile(path.join(workspace, 'app.js'), 'export function answer() {\n  return 0;\n}\n');
  await writeFile(
    path.join(workspace, 'test.js'),
    [
      "import { answer } from './app.js';",
      '',
      'if (answer() !== 42) {',
      '  throw new Error(`expected answer 42, got ${answer()}`);',
      '}',
      '',
    ].join('\n'),
  );
  return workspace;
}

describe('stage 4 verification and repair loop', () => {
  test('summarizeTestFailure preserves failed command, assertion, stack project line, and modified files', () => {
    const summary = summarizeTestFailure({
      command: 'npm test',
      exitCode: 1,
      stdout: '',
      stderr: [
        'Error: expected answer 42, got 41',
        '    at file:///repo/test.js:4:9',
        '    at ModuleJob.run (node:internal/modules/esm/module_job:343:25)',
      ].join('\n'),
      timedOut: false,
      modifiedFiles: ['app.js'],
    });

    expect(summary).toContain('Command: npm test');
    expect(summary).toContain('Exit code: 1');
    expect(summary).toContain('expected answer 42, got 41');
    expect(summary).toContain('test.js:4:9');
    expect(summary).toContain('Modified files: app.js');
  });

  test('AgentRunner automatically verifies after a successful patch and records a passing command', async () => {
    const workspaceRoot = await tempNodeProject();
    const model = new SinglePatchModel(patchReturnValue(0, 42), 'Fix applied.');

    const result = await new AgentRunner({
      workspace: new Workspace(workspaceRoot),
      model,
      permissionGuard: new PermissionGuard({ mode: 'accept-edits' }),
      verification: { enabled: true, maxRepairRounds: 3, commandTimeoutSeconds: 30 },
    }).run({ task: 'fix answer', mode: 'act' });

    expect(await readFile(path.join(workspaceRoot, 'app.js'), 'utf8')).toContain('return 42;');
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'command', command: 'npm test', exitCode: 0 }),
        expect.objectContaining({ type: 'verification', status: 'passed' }),
      ]),
    );
    expect(result.summary).toContain('Verification passed');
  });

  test('AgentRunner feeds failed verification back to the model, applies repair, and reruns tests', async () => {
    const workspaceRoot = await tempNodeProject();
    const model = new FailingThenRepairModel();

    const result = await new AgentRunner({
      workspace: new Workspace(workspaceRoot),
      model,
      permissionGuard: new PermissionGuard({ mode: 'accept-edits' }),
      verification: { enabled: true, maxRepairRounds: 3, commandTimeoutSeconds: 30 },
    }).run({ task: 'fix answer', mode: 'act' });

    expect(model.requests.some((request) => request.messages.some((message) => message.content.includes('Verification failed')))).toBe(
      true,
    );
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'repair_round', round: 1 }),
        expect.objectContaining({ type: 'command', command: 'npm test', exitCode: 1 }),
        expect.objectContaining({ type: 'command', command: 'npm test', exitCode: 0 }),
        expect.objectContaining({ type: 'verification', status: 'passed' }),
      ]),
    );
    expect(await readFile(path.join(workspaceRoot, 'app.js'), 'utf8')).toContain('return 42;');
    expect(result.summary).toContain('Verification passed');
  });

  test('AgentRunner stops repairing after maxRepairRounds and does not claim success', async () => {
    const workspaceRoot = await tempNodeProject();
    const model = new AlwaysWrongRepairModel();

    const result = await new AgentRunner({
      workspace: new Workspace(workspaceRoot),
      model,
      permissionGuard: new PermissionGuard({ mode: 'accept-edits' }),
      verification: { enabled: true, maxRepairRounds: 1, commandTimeoutSeconds: 30 },
    }).run({ task: 'fix answer', mode: 'act' });

    expect(result.events.filter((event) => event.type === 'repair_round')).toHaveLength(1);
    expect(result.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'verification', status: 'failed' })]));
    expect(result.summary).toContain('Verification failed');
    expect(result.summary).not.toContain('complete');
  });

  test('RepairLoop does not verify plan mode or sessions with no mutating tools', async () => {
    const workspaceRoot = await tempNodeProject();
    const loop = new RepairLoop(new Workspace(workspaceRoot));

    const result = await loop.verifyIfNeeded({
      mode: 'plan',
      mutatingToolRan: true,
      messages: [],
      appendEvent: async () => undefined,
    });

    expect(result.status).toBe('skipped');
    if (result.status !== 'skipped') throw new Error(`Expected skipped verification, got ${result.status}`);
    expect(result.reason).toContain('plan mode');
  });
});

class SinglePatchModel implements ModelAdapter {
  name = 'single-patch';
  private turn = 0;

  constructor(
    private readonly patch: string,
    private readonly finalText: string,
  ) {}

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    this.turn += 1;
    if (this.turn === 1) {
      yield { type: 'tool_call', id: 'patch_1', name: 'apply_patch', input: { patch: this.patch, reason: 'fix answer' } };
      yield { type: 'message_stop', stopReason: 'tool_calls' };
      return;
    }
    yield { type: 'text_delta', text: this.finalText };
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}

class FailingThenRepairModel implements ModelAdapter {
  name = 'failing-then-repair';
  requests: ModelRequest[] = [];

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    this.requests.push(input);
    if (this.requests.length === 1) {
      yield { type: 'tool_call', id: 'patch_wrong', name: 'apply_patch', input: { patch: patchReturnValue(0, 41) } };
      yield { type: 'message_stop', stopReason: 'tool_calls' };
      return;
    }
    if (this.requests.length === 2) {
      yield { type: 'tool_call', id: 'patch_repair', name: 'apply_patch', input: { patch: patchReturnValue(41, 42) } };
      yield { type: 'message_stop', stopReason: 'tool_calls' };
      return;
    }
    yield { type: 'text_delta', text: 'Repair applied.' };
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}

class AlwaysWrongRepairModel implements ModelAdapter {
  name = 'always-wrong';
  private value = 0;

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    const from = this.value;
    this.value += 1;
    yield {
      type: 'tool_call',
      id: `patch_${this.value}`,
      name: 'apply_patch',
      input: { patch: patchReturnValue(from, this.value) },
    };
    yield { type: 'message_stop', stopReason: 'tool_calls' };
  }
}

function patchReturnValue(from: number, to: number): string {
  return [
    'diff --git a/app.js b/app.js',
    '--- a/app.js',
    '+++ b/app.js',
    '@@ -1,3 +1,3 @@',
    ' export function answer() {',
    `-  return ${from};`,
    `+  return ${to};`,
    ' }',
    '',
  ].join('\n');
}
