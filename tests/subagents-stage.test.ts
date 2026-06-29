import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../src/model/ModelAdapter.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { SessionStore } from '../src/session/SessionStore.js';
import { SubagentRunner } from '../src/agent/SubagentRunner.js';
import { SubagentTeamRunner } from '../src/agent/SubagentTeamRunner.js';
import { BackgroundTaskStore } from '../src/tasks/BackgroundTaskStore.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { CheckpointManager } from '../src/workspace/CheckpointManager.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempSubagentWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-subagents-'));
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }));
  await writeFile(path.join(workspace, 'auth.ts'), 'export function login() { return "ok"; }\n');
  return workspace;
}

describe('stage 9 subagents', () => {
  test('ExploreAgent builds independent context, exposes read-only tools, executes through ToolExecutor, and records trace events', async () => {
    const workspace = new Workspace(await tempSubagentWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const model = new ScriptedSubagentModel([
      [
        { type: 'text_delta', text: 'Inspecting auth.ts\n' },
        { type: 'tool_call', id: 'tool_1', name: 'read_file', input: { path: 'auth.ts' } },
        { type: 'message_stop', stopReason: 'tool_use' },
      ],
      [
        { type: 'text_delta', text: 'Summary: auth.ts contains login.\n- Read auth.ts\n' },
        { type: 'message_stop', stopReason: 'end_turn' },
      ],
    ]);
    const sessionStore = new SessionStore(workspace.root);
    const session = await sessionStore.create({ task: 'parent task', mode: 'act', model: model.name });

    const result = await new SubagentRunner({
      workspace,
      model,
      contextBuilder: new ContextBuilder(workspace),
      toolRegistry: registry,
      toolExecutor: new ToolExecutor(registry),
      sessionStore,
      parentSessionId: session.id,
    }).run('ExploreAgent', { task: 'inspect auth login' });
    const loaded = await sessionStore.load(session.id);

    expect(model.requests[0].system).toContain('## Subagent');
    expect(model.requests[0].system).toContain('ExploreAgent');
    expect(model.requests[0].tools.every((tool) => tool.readOnly)).toBe(true);
    expect(result.summary).toContain('auth.ts contains login');
    expect(result.relevantFiles).toContain('auth.ts');
    expect(loaded.events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'subagent_start',
        'subagent_context',
        'subagent_tool_call',
        'subagent_tool_result',
        'subagent_result',
      ]),
    );
  });

  test('SubagentRunner loads project-defined agents from .vibe/agents markdown files', async () => {
    const root = await tempSubagentWorkspace();
    await mkdir(path.join(root, '.vibe/agents'), { recursive: true });
    await writeFile(
      path.join(root, '.vibe/agents/SecurityAgent.md'),
      [
        '---',
        'mode: plan',
        'tools:',
        '  - grep',
        '---',
        'Inspect auth and authorization risks. Never modify files.',
        '',
      ].join('\n'),
    );
    const workspace = new Workspace(root);
    const registry = createBuiltinToolRegistry(workspace);
    const model = new ScriptedSubagentModel([
      [{ type: 'text_delta', text: 'Security review complete.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    const result = await new SubagentRunner({
      workspace,
      model,
      contextBuilder: new ContextBuilder(workspace),
      toolRegistry: registry,
      toolExecutor: new ToolExecutor(registry),
    }).run('SecurityAgent', { task: 'inspect auth login' });

    expect(model.requests[0].system).toContain('Name: SecurityAgent');
    expect(model.requests[0].system).toContain('Inspect auth and authorization risks');
    expect(model.requests[0].tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['grep', 'read_file']));
    expect(model.requests[0].tools.map((tool) => tool.name)).not.toContain('write_file');
    expect(result.summary).toContain('Security review complete');
  });

  test('SubagentTeamRunner runs project-defined agents in selected teams', async () => {
    const root = await tempSubagentWorkspace();
    await mkdir(path.join(root, '.vibe/agents'), { recursive: true });
    await writeFile(path.join(root, '.vibe/agents/SecurityAgent.md'), 'Check security-sensitive changes.\n');
    const workspace = new Workspace(root);
    const registry = createBuiltinToolRegistry(workspace);
    const model = new ScriptedSubagentModel([
      [{ type: 'text_delta', text: 'SecurityAgent summary.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
      [{ type: 'text_delta', text: 'ReviewAgent summary.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    const result = await new SubagentTeamRunner({
      workspace,
      model,
      contextBuilder: new ContextBuilder(workspace),
      toolRegistry: registry,
      toolExecutor: new ToolExecutor(registry),
    }).runTeam({ task: 'inspect auth flow', agents: ['SecurityAgent', 'ReviewAgent'] });

    expect(result.results.map((item) => item.name)).toEqual(['SecurityAgent', 'ReviewAgent']);
    expect(result.summary).toContain('SecurityAgent summary');
  });

  test('AgentRunner advertises project-defined subagents in delegation tool descriptions', async () => {
    const root = await tempSubagentWorkspace();
    await mkdir(path.join(root, '.vibe/agents'), { recursive: true });
    await writeFile(
      path.join(root, '.vibe/agents/SecurityAgent.md'),
      [
        '---',
        'description: Security review for auth and authorization changes.',
        'mode: plan',
        'tools:',
        '  - grep',
        '---',
        'Inspect auth and authorization risks. Never modify files.',
        '',
      ].join('\n'),
    );
    const workspace = new Workspace(root);
    const model = new ScriptedSubagentModel([
      [{ type: 'text_delta', text: 'Parent done.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    await new AgentRunner({ workspace, model }).run({ task: 'delegate security review', mode: 'plan' });
    const runSubagent = model.requests[0].tools.find((tool) => tool.name === 'run_subagent');
    const runSubagents = model.requests[0].tools.find((tool) => tool.name === 'run_subagents');

    expect(runSubagent?.description).toContain('SecurityAgent');
    expect(runSubagent?.description).toContain('Security review for auth');
    expect(runSubagents?.description).toContain('SecurityAgent');
  });

  test('ImplementAgent cannot bypass the shared permission guard for writes', async () => {
    const workspace = new Workspace(await tempSubagentWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const model = new ScriptedSubagentModel([
      [
        { type: 'tool_call', id: 'tool_1', name: 'write_file', input: { path: 'created.ts', content: 'export const x = 1;\n' } },
        { type: 'message_stop', stopReason: 'tool_use' },
      ],
      [{ type: 'text_delta', text: 'Write was denied by policy.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    const result = await new SubagentRunner({
      workspace,
      model,
      contextBuilder: new ContextBuilder(workspace),
      toolRegistry: registry,
      toolExecutor: new ToolExecutor(registry, {
        permissionGuard: new PermissionGuard({ mode: 'ask' }),
      }),
    }).run('ImplementAgent', { task: 'create a file' });

    expect(result.toolResults[0]).toMatchObject({ tool: 'write_file', isError: true });
    expect(result.toolResults[0].content).toContain('requires approval');
    await expect(readFile(path.join(workspace.root, 'created.ts'), 'utf8')).rejects.toThrow();
  });

  test('ImplementAgent creates a restorable checkpoint before mutating files', async () => {
    const workspace = new Workspace(await tempSubagentWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const model = new ScriptedSubagentModel([
      [
        { type: 'tool_call', id: 'tool_1', name: 'write_file', input: { path: 'auth.ts', content: 'export function login() { return "changed"; }\n' } },
        { type: 'message_stop', stopReason: 'tool_use' },
      ],
      [{ type: 'text_delta', text: 'Changed auth.ts.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    const result = await new SubagentRunner({
      workspace,
      model,
      contextBuilder: new ContextBuilder(workspace),
      toolRegistry: registry,
      toolExecutor: new ToolExecutor(registry, {
        permissionGuard: new PermissionGuard({ mode: 'accept-edits' }),
      }),
    }).run('ImplementAgent', { task: 'change auth login' });

    const checkpointEvent = result.events.find((event) => event.type === 'checkpoint_created');
    expect(checkpointEvent?.checkpointId).toEqual(expect.stringMatching(/^cp_/));
    expect(await readFile(path.join(workspace.root, 'auth.ts'), 'utf8')).toContain('changed');

    await new CheckpointManager(workspace).restore(String(checkpointEvent!.checkpointId));

    expect(await readFile(path.join(workspace.root, 'auth.ts'), 'utf8')).toBe('export function login() { return "ok"; }\n');
  });

  test('ReviewAgent rejects mutating tool calls even when the shared executor would allow them', async () => {
    const workspace = new Workspace(await tempSubagentWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const model = new ScriptedSubagentModel([
      [
        { type: 'tool_call', id: 'tool_1', name: 'write_file', input: { path: 'review-edit.ts', content: 'bad\n' } },
        { type: 'message_stop', stopReason: 'tool_use' },
      ],
      [{ type: 'text_delta', text: 'Review complete.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    const result = await new SubagentRunner({
      workspace,
      model,
      contextBuilder: new ContextBuilder(workspace),
      toolRegistry: registry,
      toolExecutor: new ToolExecutor(registry),
    }).run('ReviewAgent', { task: 'review current diff' });

    expect(result.toolResults[0]).toMatchObject({ tool: 'write_file', isError: true });
    expect(result.toolResults[0].content).toContain('not allowed for ReviewAgent');
    await expect(readFile(path.join(workspace.root, 'review-edit.ts'), 'utf8')).rejects.toThrow();
  });

  test('AgentRunner exposes run_subagent as a tool and records the child trace in the parent session', async () => {
    const workspace = new Workspace(await tempSubagentWorkspace());
    const model = new ScriptedSubagentModel([
      [
        {
          type: 'tool_call',
          id: 'tool_parent',
          name: 'run_subagent',
          input: { name: 'ExploreAgent', task: 'inspect auth.ts' },
        },
        { type: 'message_stop', stopReason: 'tool_use' },
      ],
      [{ type: 'text_delta', text: 'Summary: auth.ts is relevant.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
      [{ type: 'text_delta', text: 'Parent done after delegation.\n' }, { type: 'message_stop', stopReason: 'end_turn' }],
    ]);

    const result = await new AgentRunner({ workspace, model }).run({ task: 'delegate exploration', mode: 'plan' });

    expect(model.requests[0].tools.map((tool) => tool.name)).toContain('run_subagent');
    expect(model.requests[0].tools.map((tool) => tool.name)).toContain('run_subagents');
    expect(result.events.find((event) => event.type === 'tool_call' && event.name === 'run_subagent')).toBeTruthy();
    expect(result.events.map((event) => event.type)).toEqual(
      expect.arrayContaining(['subagent_start', 'subagent_context', 'subagent_result']),
    );
    expect(result.events.find((event) => event.type === 'tool_result')?.content).toContain('ExploreAgent completed');
  });

  test('SubagentTeamRunner starts selected agents in parallel and aggregates results', async () => {
    const started: string[] = [];
    let resolveAllStarted!: () => void;
    let release!: () => void;
    const allStarted = new Promise<void>((resolve) => {
      resolveAllStarted = resolve;
    });
    const blocker = new Promise<void>((resolve) => {
      release = resolve;
    });

    const promise = new SubagentTeamRunner({
      runSubagent: async (name, input) => {
        started.push(`${name}:${input.task}`);
        if (started.length === 2) resolveAllStarted();
        await blocker;
        return {
          name,
          summary: `${name} summary`,
          relevantFiles: [],
          recommendedPlan: [],
          toolResults: [],
          events: [],
        };
      },
    }).runTeam({ task: 'inspect auth flow', agents: ['ExploreAgent', 'ReviewAgent'] });

    await allStarted;
    expect(started).toEqual(['ExploreAgent:inspect auth flow', 'ReviewAgent:inspect auth flow']);
    release();

    const result = await promise;
    expect(result.summary).toContain('ExploreAgent summary');
    expect(result.summary).toContain('ReviewAgent summary');
    expect(result.results.map((item) => item.name)).toEqual(['ExploreAgent', 'ReviewAgent']);
  }, 2_000);

  test('SubagentTeamRunner preserves cancellation when agents finish after user cancellation', async () => {
    const taskStore = new BackgroundTaskStore(await tempSubagentWorkspace());
    const started: string[] = [];
    let resolveAllStarted!: () => void;
    let release!: () => void;
    const allStarted = new Promise<void>((resolve) => {
      resolveAllStarted = resolve;
    });
    const blocker = new Promise<void>((resolve) => {
      release = resolve;
    });

    const promise = new SubagentTeamRunner({
      taskStore,
      runSubagent: async (name, input) => {
        started.push(`${name}:${input.task}`);
        if (started.length === 2) resolveAllStarted();
        await blocker;
        return {
          name,
          summary: `${name} late summary`,
          relevantFiles: [],
          recommendedPlan: [],
          toolResults: [],
          events: [],
        };
      },
    }).runTeam({ task: 'inspect auth flow', agents: ['ExploreAgent', 'ReviewAgent'] });

    await allStarted;
    const [parentTask] = await taskStore.list();
    await taskStore.cancel(parentTask.id, { summary: 'Stopped from TUI' });
    release();

    const result = await promise;
    const loaded = await taskStore.load(parentTask.id);

    expect(result.cancelled).toBe(true);
    expect(loaded.status).toBe('cancelled');
    expect(loaded.summary).toBe('Stopped from TUI');
    expect(loaded.events.map((event) => event.type)).not.toContain('completed');
  }, 2_000);

  test('SubagentTeamRunner links child agent tasks to the parent team task', async () => {
    const taskStore = new BackgroundTaskStore(await tempSubagentWorkspace());

    const result = await new SubagentTeamRunner({ taskStore }).runTeam({
      task: 'inspect auth flow',
      agents: ['ExploreAgent', 'ReviewAgent'],
    });
    const tasks = await taskStore.list();
    const children = tasks.filter((task) => task.parentTaskId === result.taskId);

    expect(result.taskId).toBeTruthy();
    expect(children.map((task) => task.worker).sort()).toEqual(['ExploreAgent', 'ReviewAgent']);
  });

  test('SubagentTeamRunner aborts running child agents when the parent task is cancelled', async () => {
    const taskStore = new BackgroundTaskStore(await tempSubagentWorkspace());
    const observedSignals: Array<AbortSignal | undefined> = [];
    let resolveAllStarted!: () => void;
    const allStarted = new Promise<void>((resolve) => {
      resolveAllStarted = resolve;
    });

    const promise = new SubagentTeamRunner({
      taskStore,
      runSubagent: async (name, input) => {
        observedSignals.push(input.signal);
        if (observedSignals.length === 2) resolveAllStarted();
        const aborted = await waitForAbort(input.signal, 200);
        return {
          name,
          summary: aborted ? `${name} aborted` : `${name} not aborted`,
          relevantFiles: [],
          recommendedPlan: [],
          toolResults: [],
          events: [],
        };
      },
    }).runTeam({ task: 'inspect auth flow', agents: ['ExploreAgent', 'ReviewAgent'] });

    await allStarted;
    const parentTask = (await taskStore.list()).find((task) => task.worker === 'AgentTeam');
    expect(parentTask).toBeTruthy();
    await taskStore.cancel(parentTask!.id, { summary: 'Stopped from board' });

    const result = await promise;

    expect(observedSignals.every((signal) => signal?.aborted)).toBe(true);
    expect(result.cancelled).toBe(true);
  }, 2_000);
});

class ScriptedSubagentModel implements ModelAdapter {
  name = 'scripted-subagent';
  readonly requests: ModelRequest[] = [];
  private index = 0;

  constructor(private readonly turns: ModelEvent[][]) {}

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    this.requests.push(input);
    const events = this.turns[Math.min(this.index, this.turns.length - 1)] ?? [];
    this.index += 1;
    for (const event of events) yield event;
  }
}

function waitForAbort(signal: AbortSignal | undefined, timeoutMs: number): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(false), timeoutMs);
    const onAbort = () => {
      clearTimeout(timeout);
      resolve(true);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
