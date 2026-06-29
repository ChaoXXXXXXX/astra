import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { SubagentRunner } from '../src/agent/SubagentRunner.js';
import { initializeVibeProject } from '../src/cli/commands/init.js';
import { MemoryManager } from '../src/memory/MemoryManager.js';
import { formatMemoryList } from '../src/memory/MemoryFormatter.js';
import { ScopedMemoryStore } from '../src/memory/ScopedMemoryStore.js';
import { ApprovalStore } from '../src/permission/ApprovalStore.js';
import { formatPermissionProfile, formatPermissionRules } from '../src/permission/PermissionFormatter.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { PermissionRuleStore } from '../src/permission/PermissionRuleStore.js';
import { BackgroundTaskStore } from '../src/tasks/BackgroundTaskStore.js';
import { formatAgentResultComparison, formatAgentTaskBoard, formatTaskDetail, formatTaskList } from '../src/tasks/TaskFormatter.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  await initializeVibeProject(root);
  return root;
}

describe('platform control layer 1/2/3', () => {
  test('BackgroundTaskStore persists task lifecycle and renders task panels', async () => {
    const root = await tempWorkspace('vibe-tasks-');
    const store = new BackgroundTaskStore(root);

    const task = await store.create({
      type: 'agent',
      title: 'Explore auth flow',
      worker: 'ExploreAgent',
      parentSessionId: 's_parent',
    });
    await store.appendEvent(task.id, { type: 'progress', message: 'read auth files' });
    await store.complete(task.id, { summary: 'auth flow inspected', sessionId: 's_child' });

    const loaded = await store.load(task.id);
    const listed = await store.list();

    expect(loaded.status).toBe('complete');
    expect(loaded.events.map((event) => event.type)).toEqual(['created', 'progress', 'completed']);
    expect(listed[0].id).toBe(task.id);
    expect(formatTaskList(listed)).toContain('ExploreAgent');
    expect(formatTaskDetail(loaded)).toContain('auth flow inspected');
  });

  test('agent task board summarizes team status and recent task evidence', async () => {
    const root = await tempWorkspace('vibe-agent-board-');
    const store = new BackgroundTaskStore(root);
    const running = await store.create({ type: 'workflow', title: 'Inspect auth flow', worker: 'AgentTeam' });
    await store.appendEvent(running.id, { type: 'agent_start', message: 'ExploreAgent' });
    await store.appendEvent(running.id, { type: 'agent_start', message: 'ReviewAgent' });
    await store.appendEvent(running.id, { type: 'agent_complete', message: 'ExploreAgent' });
    const complete = await store.create({ type: 'agent', title: 'Review auth flow', worker: 'ReviewAgent' });
    await store.complete(complete.id, { summary: 'No blocker found' });
    const failed = await store.create({ type: 'agent', title: 'Test auth flow', worker: 'TestAgent' });
    await store.fail(failed.id, { error: 'Tests failed' });

    const board = formatAgentTaskBoard(await store.list());

    expect(board).toContain('Agent Board');
    expect(board).toContain('3 tasks');
    expect(board).toContain('1 running');
    expect(board).toContain('1 complete');
    expect(board).toContain('1 failed');
    expect(board).toContain('AgentTeam');
    expect(board).toContain('ReviewAgent');
    expect(board).toContain('agents: ExploreAgent complete, ReviewAgent running');
    expect(board).toContain('agent_complete: ExploreAgent');
  });

  test('agent task board supports cancellation and result comparison views', async () => {
    const root = await tempWorkspace('vibe-agent-compare-');
    const store = new BackgroundTaskStore(root);
    const team = await store.create({ type: 'workflow', title: 'Inspect checkout flow', worker: 'AgentTeam' });
    await store.appendEvent(team.id, { type: 'agent_start', message: 'ExploreAgent', name: 'ExploreAgent' });
    await store.appendEvent(team.id, { type: 'agent_complete', message: 'ExploreAgent', name: 'ExploreAgent', summary: 'Found checkout.ts and payment.ts.' });
    await store.appendEvent(team.id, { type: 'agent_failed', message: 'TestAgent', name: 'TestAgent', error: 'pnpm test failed' });
    await store.cancel(team.id, { summary: 'User stopped the team run.' });

    const loaded = await store.load(team.id);
    const board = formatAgentTaskBoard(await store.list());
    const comparison = formatAgentResultComparison(loaded);

    expect(loaded.status).toBe('cancelled');
    expect(board).toContain('1 cancelled');
    expect(board).toContain('agents: ExploreAgent complete, TestAgent failed');
    expect(comparison).toContain('Agent Result Comparison');
    expect(comparison).toContain('ExploreAgent\tcomplete\tFound checkout.ts and payment.ts.');
    expect(comparison).toContain('TestAgent\tfailed\tpnpm test failed');
  });

  test('agent board marks still-running members as cancelled when a team is cancelled', async () => {
    const root = await tempWorkspace('vibe-agent-cancel-members-');
    const store = new BackgroundTaskStore(root);
    const team = await store.create({ type: 'workflow', title: 'Inspect checkout flow', worker: 'AgentTeam' });
    await store.appendEvent(team.id, { type: 'agent_start', message: 'ReviewAgent', name: 'ReviewAgent' });
    await store.cancel(team.id);

    expect(formatAgentTaskBoard(await store.list())).toContain('agents: ReviewAgent cancelled');
  });

  test('BackgroundTaskStore serializes concurrent task events and survives corrupt task files', async () => {
    const root = await tempWorkspace('vibe-task-concurrency-');
    const store = new BackgroundTaskStore(root);
    const task = await store.create({ type: 'workflow', title: 'Parallel team', worker: 'AgentTeam' });

    await Promise.all(
      Array.from({ length: 20 }, (_, index) => store.appendEvent(task.id, { type: 'progress', message: `event ${index}` })),
    );
    await writeFile(path.join(root, '.vibe/tasks/task_corrupt.json'), '{ not-json', 'utf8');

    const loaded = await store.load(task.id);
    const listed = await store.list();

    expect(loaded.events.filter((event) => event.type === 'progress')).toHaveLength(20);
    expect(formatAgentTaskBoard(listed)).toContain('corrupt task file');
  });

  test('BackgroundTaskStore treats cancelled tasks as terminal', async () => {
    const root = await tempWorkspace('vibe-task-cancel-terminal-');
    const store = new BackgroundTaskStore(root);
    const task = await store.create({ type: 'workflow', title: 'Parallel team', worker: 'AgentTeam' });

    await store.cancel(task.id, { summary: 'Stopped by user' });
    await store.complete(task.id, { summary: 'Late completion' });
    await store.fail(task.id, { error: 'Late failure' });

    const loaded = await store.load(task.id);

    expect(loaded.status).toBe('cancelled');
    expect(loaded.summary).toBe('Stopped by user');
    expect(loaded.events.map((event) => event.type)).toEqual(['created', 'cancelled']);
  });

  test('BackgroundTaskStore cascades cancellation to running child tasks', async () => {
    const root = await tempWorkspace('vibe-task-cancel-cascade-');
    const store = new BackgroundTaskStore(root);
    const parent = await store.create({ type: 'workflow', title: 'Team run', worker: 'AgentTeam' });
    const child = await store.create({
      type: 'agent',
      title: 'Review auth flow',
      worker: 'ReviewAgent',
      parentTaskId: parent.id,
    });

    await store.cancel(parent.id, { summary: 'Stopped by user' });

    expect((await store.load(parent.id)).status).toBe('cancelled');
    expect((await store.load(child.id)).status).toBe('cancelled');
    expect((await store.load(child.id)).summary).toBe('Stopped by user');
  });

  test('SubagentRunner records background task lifecycle when a task store is supplied', async () => {
    const root = await tempWorkspace('vibe-subagent-task-');
    const taskStore = new BackgroundTaskStore(root);

    const result = await new SubagentRunner({
      taskStore,
      parentSessionId: 's_parent',
    }).run('ExploreAgent', { task: 'inspect login controller' });
    const tasks = await taskStore.list();

    expect(result.name).toBe('ExploreAgent');
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      type: 'agent',
      status: 'complete',
      worker: 'ExploreAgent',
      parentSessionId: 's_parent',
      title: 'inspect login controller',
    });
  });

  test('PermissionRuleStore persists allow and deny rules used by ToolExecutor', async () => {
    const root = await tempWorkspace('vibe-permissions-');
    const workspace = new Workspace(root);
    const registry = createBuiltinToolRegistry(workspace);
    const ruleStore = new PermissionRuleStore(root);

    await ruleStore.add({ tool: 'write_file', pattern: 'allowed.txt', decision: 'allow', reason: 'trusted generated file' });
    await ruleStore.add({ tool: 'write_file', pattern: 'blocked.txt', decision: 'deny', reason: 'protected file' });

    const approvalStore = new ApprovalStore(await ruleStore.list());
    const executor = new ToolExecutor(registry, {
      permissionGuard: new PermissionGuard({ mode: 'ask' }),
      approvalStore,
    });

    const allowed = await executor.execute('write_file', { path: 'allowed.txt', content: 'ok' }, { workspace });
    const blocked = await executor.execute('write_file', { path: 'blocked.txt', content: 'no' }, { workspace });

    expect(allowed.isError).toBeFalsy();
    expect(blocked.isError).toBe(true);
    expect(blocked.content).toContain('protected file');
    expect(formatPermissionRules(await ruleStore.list())).toContain('write_file');
    expect(
      formatPermissionProfile({
        mode: 'yolo',
        rules: await ruleStore.list(),
      }),
    ).toContain('Mode: yolo');
    expect(
      formatPermissionProfile({
        mode: 'yolo',
        rules: await ruleStore.list(),
      }),
    ).toContain('Rules: 1 allow, 1 deny');
    expect(
      formatPermissionProfile({
        mode: 'yolo',
        rules: await ruleStore.list(),
      }),
    ).toContain('/permissions trust');
  });

  test('ApprovalStore gives deny rules precedence over matching allow rules', () => {
    const store = new ApprovalStore([
      { tool: 'delete_file', pattern: '*', decision: 'allow', reason: 'trusted workspace' },
      { tool: 'delete_file', pattern: 'important.ts', decision: 'deny', reason: 'protected source' },
    ]);

    expect(store.find('delete_file', { path: 'important.ts' })).toMatchObject({
      decision: 'deny',
      reason: 'protected source',
    });
    expect(store.find('delete_file', { path: 'scratch.ts' })).toMatchObject({
      decision: 'allow',
      reason: 'trusted workspace',
    });
  });

  test('ScopedMemoryStore writes project, team, agent, and session memory and MemoryManager loads it', async () => {
    const root = await tempWorkspace('vibe-memory-scopes-');
    const store = new ScopedMemoryStore(root);

    await store.add({ scope: 'project', content: 'Use pnpm test for verification.', source: 'manual' });
    await store.add({ scope: 'team', content: 'Prefer small focused changes.', source: 'manual' });
    await store.add({ scope: 'agent', id: 'ReviewAgent', content: 'Prioritize regressions and missing tests.', source: 'manual' });
    await store.add({ scope: 'session', id: 's_123', content: 'User prefers lightweight alignment.', source: 'manual' });

    const entries = await store.list();
    const context = await new MemoryManager(root).loadContext({ sessionId: 's_123', agentName: 'ReviewAgent' });

    expect(entries).toHaveLength(4);
    expect(await store.show('agent', 'ReviewAgent')).toContain('Prioritize regressions');
    expect(context.scopedMemory).toContain('Use pnpm test');
    expect(context.scopedMemory).toContain('Prefer small focused changes');
    expect(context.scopedMemory).toContain('Prioritize regressions');
    expect(context.scopedMemory).toContain('User prefers lightweight alignment');
    expect(formatMemoryList(entries)).toContain('project');
  });
});
