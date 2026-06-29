import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { describe, expect, test } from 'vitest';
import { ChatSession } from '../src/cli/chat/ChatSession.js';
import { commandFromInput, completeChatInput } from '../src/cli/chat/ChatCommandRouter.js';
import {
  createApprovalPrompt,
  parseApprovalInput,
  type ApprovalRequest,
} from '../src/cli/ui/approvalPrompt.js';
import { renderMarkdown } from '../src/cli/ui/markdown.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../src/model/ModelAdapter.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { Workspace } from '../src/workspace/Workspace.js';
import type { SessionEvent } from '../src/session/Session.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-stage2-'));
  await writeFile(path.join(workspace, 'auth.ts'), 'export const login = () => "ok";\n');
  return workspace;
}

describe('stage 2 chat and approval UX', () => {
  test('parseApprovalInput supports allow once, allow always, deny, and diff decisions', () => {
    expect(parseApprovalInput('y')).toEqual({ type: 'allow_once' });
    expect(parseApprovalInput('a')).toEqual({ type: 'allow_always' });
    expect(parseApprovalInput('n')).toEqual({ type: 'deny' });
    expect(parseApprovalInput('d')).toEqual({ type: 'show_diff' });
    expect(parseApprovalInput('')).toEqual({ type: 'deny' });
  });

  test('createApprovalPrompt loops through diff preview before final approval', async () => {
    const rendered: string[] = [];
    const answers = ['d', 'y'];
    const prompt = createApprovalPrompt({
      ask: async () => answers.shift() ?? 'n',
      write: (message) => rendered.push(message),
    });

    const decision = await prompt({
      tool: 'apply_patch',
      reason: 'change greeting',
      risk: ['modifies source'],
      affectedFiles: ['auth.ts'],
      diff: 'diff --git a/auth.ts b/auth.ts',
    });

    expect(decision).toEqual({ type: 'allow_once' });
    expect(rendered.join('\n')).toContain('Agent requests tool: apply_patch');
    expect(rendered.join('\n')).toContain('diff --git a/auth.ts b/auth.ts');
  });

  test('ToolExecutor denies ask-level tools without approval and allows them after approval', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);

    const denied = await new ToolExecutor(registry, {
      permissionGuard: new PermissionGuard({ mode: 'ask' }),
    }).execute('write_file', { path: 'created.txt', content: 'hello' }, { workspace });
    expect(denied.isError).toBe(true);
    expect(denied.content).toContain('requires approval');

    const approved = await new ToolExecutor(registry, {
      permissionGuard: new PermissionGuard({ mode: 'ask' }),
      approvalPrompt: async (request: ApprovalRequest) => {
        expect(request.tool).toBe('write_file');
        return { type: 'allow_once' };
      },
    }).execute('write_file', { path: 'created.txt', content: 'hello' }, { workspace });
    expect(approved.isError).toBeFalsy();
    expect(approved.content).toContain('Wrote created.txt');
  });

  test('AgentRunner routes ask-level model tool calls through approval before execution', async () => {
    const workspace = new Workspace(await tempWorkspace());

    const denied = await new AgentRunner({
      workspace,
      model: new WriteFileModel(),
      permissionGuard: new PermissionGuard({ mode: 'ask' }),
      approvalPrompt: async () => ({ type: 'deny' }),
    }).run({ task: 'write a file', mode: 'act' });

    expect(denied.events.find((event) => event.type === 'tool_result')?.isError).toBe(true);
    expect(denied.events.find((event) => event.type === 'tool_result')?.content).toContain('User denied');

    const approvedWorkspace = new Workspace(await tempWorkspace());
    const approved = await new AgentRunner({
      workspace: approvedWorkspace,
      model: new WriteFileModel(),
      permissionGuard: new PermissionGuard({ mode: 'ask' }),
      approvalPrompt: async () => ({ type: 'allow_once' }),
    }).run({ task: 'write a file', mode: 'act' });

    expect(approved.events.find((event) => event.type === 'tool_result')?.isError).toBe(false);
    expect(await approvedWorkspace.readText('agent-created.txt')).toBe('hello');
  });

  test('commandFromInput maps slash commands to stable chat tasks and modes', () => {
    expect(commandFromInput('/plan inspect auth')).toEqual({ mode: 'plan', task: 'inspect auth', command: 'plan' });
    expect(commandFromInput('/act fix auth')).toEqual({ mode: 'act', task: 'fix auth', command: 'act' });
    expect(commandFromInput('/test')).toEqual({
      mode: 'act',
      task: 'Run tests and analyze failures.',
      command: 'test',
    });
    expect(commandFromInput('/review')).toEqual({
      mode: 'plan',
      task: 'Review the current git diff for bugs, regressions, and missing tests.',
      command: 'review',
    });
    expect(commandFromInput('fix auth')).toEqual({ mode: 'act', task: 'fix auth', command: 'prompt' });
  });

  test('completeChatInput completes chat slash commands and subagent mentions', () => {
    expect(completeChatInput('/p')).toEqual(['/plan ']);
    expect(completeChatInput('/rev')).toEqual(['/review ']);
    expect(completeChatInput('/un')).toEqual(['/undo ']);
    expect(completeChatInput('/q')).toEqual(['/quit ']);
    expect(completeChatInput('@R', { subagentNames: ['ReviewAgent', 'SecurityAgent'] })).toEqual(['@ReviewAgent ']);
    expect(completeChatInput('fix login', { subagentNames: ['ReviewAgent'] })).toEqual([]);
  });

  test('ChatSession runs multiple turns, preserves last plan, and exits cleanly', async () => {
    const calls: Array<{ mode: string; task: string }> = [];
    const output: string[] = [];
    const session = new ChatSession({
      lines: ['/plan inspect auth', '/act', '/test', '/review', '/exit'],
      write: (message) => output.push(message),
      runAgent: async ({ mode, task }) => {
        calls.push({ mode, task });
        return { sessionId: `s_${calls.length}`, summary: `${mode}:${task}`, events: [] };
      },
    });

    await session.run();

    expect(calls).toEqual([
      { mode: 'plan', task: 'inspect auth' },
      { mode: 'act', task: 'inspect auth' },
      { mode: 'act', task: 'Run tests and analyze failures.' },
      { mode: 'plan', task: 'Review the current git diff for bugs, regressions, and missing tests.' },
    ]);
    expect(output.join('\n')).toContain('直接描述你想改什么');
    expect(output.join('\n')).toContain('Session: s_1');
    expect(output.join('\n')).toContain('Bye.');
  });

  test('ChatSession routes @SubagentName prompts to subagent teams', async () => {
    const agentCalls: Array<{ mode: string; task: string }> = [];
    const teamCalls: Array<{ agents?: string[]; task: string }> = [];
    const output: string[] = [];
    const session = new ChatSession({
      lines: ['@ReviewAgent inspect auth', '/exit'],
      write: (message) => output.push(`${message}\n`),
      runAgent: async ({ mode, task }) => {
        agentCalls.push({ mode, task });
        return { sessionId: 's_agent', summary: 'unused', events: [] };
      },
      runAgents: async (task, agents) => {
        teamCalls.push({ agents, task });
        return 'ReviewAgent completed.';
      },
    });

    await session.run();

    expect(agentCalls).toEqual([]);
    expect(teamCalls).toEqual([{ agents: ['ReviewAgent'], task: 'inspect auth' }]);
    expect(output.join('')).toContain('ReviewAgent completed.');
    expect(output.join('')).toContain('Bye.');
  });

  test('ChatSession routes /undo to latest checkpoint restore without running the agent', async () => {
    const agentCalls: Array<{ mode: string; task: string }> = [];
    const output: string[] = [];
    const session = new ChatSession({
      lines: ['/undo', '/exit'],
      write: (message) => output.push(`${message}\n`),
      runAgent: async ({ mode, task }) => {
        agentCalls.push({ mode, task });
        return { sessionId: 's_agent', summary: 'unused', events: [] };
      },
      undoLastCheckpoint: async () => 'Restored checkpoint cp_latest',
    });

    await session.run();

    expect(agentCalls).toEqual([]);
    expect(output.join('')).toContain('Restored checkpoint cp_latest');
    expect(output.join('')).toContain('Bye.');
  });

  test('ChatSession routes /undo preview without running the agent', async () => {
    const agentCalls: Array<{ mode: string; task: string }> = [];
    const output: string[] = [];
    const previews: Array<string | undefined> = [];
    const session = new ChatSession({
      lines: ['/undo preview', '/exit'],
      write: (message) => output.push(`${message}\n`),
      runAgent: async ({ mode, task }) => {
        agentCalls.push({ mode, task });
        return { sessionId: 's_agent', summary: 'unused', events: [] };
      },
      undoLastCheckpoint: async (action) => {
        previews.push(action);
        return 'Checkpoint Restore Preview cp_latest';
      },
    });

    await session.run();

    expect(agentCalls).toEqual([]);
    expect(previews).toEqual(['preview']);
    expect(output.join('')).toContain('Checkpoint Restore Preview cp_latest');
  });

  test('ChatSession aborts the active agent turn through the installed interrupt handler', async () => {
    const output: string[] = [];
    let interrupt: (() => void) | undefined;
    let cleanupCalled = false;
    let observedSignal: AbortSignal | undefined;
    const abortError = Object.assign(new Error('aborted by test'), { name: 'AbortError' });
    const session = new ChatSession({
      lines: ['long task', '/exit'],
      write: (message) => output.push(`${message}\n`),
      installInterruptHandler: (handler) => {
        interrupt = handler;
        return () => {
          cleanupCalled = true;
        };
      },
      runAgent: async ({ signal }) => {
        observedSignal = signal;
        expect(signal?.aborted).toBe(false);
        interrupt?.();
        expect(signal?.aborted).toBe(true);
        throw abortError;
      },
    });

    await session.run();

    expect(cleanupCalled).toBe(true);
    expect(observedSignal?.aborted).toBe(true);
    expect(output.join('')).toContain('正在停止当前任务');
    expect(output.join('')).toContain('当前任务已取消');
    expect(output.join('')).toContain('Bye.');
  });

  test('ChatSession aborts active @agent team runs through the installed interrupt handler', async () => {
    const output: string[] = [];
    let interrupt: (() => void) | undefined;
    let observedSignal: AbortSignal | undefined;
    const abortError = Object.assign(new Error('aborted by test'), { name: 'AbortError' });
    const session = new ChatSession({
      lines: ['@ReviewAgent inspect auth', '/exit'],
      write: (message) => output.push(`${message}\n`),
      installInterruptHandler: (handler) => {
        interrupt = handler;
        return () => undefined;
      },
      runAgent: async () => ({ sessionId: 's_unused', summary: 'unused', events: [] }),
      runAgents: async (_task, _agents, signal) => {
        observedSignal = signal;
        expect(signal?.aborted).toBe(false);
        interrupt?.();
        expect(signal?.aborted).toBe(true);
        throw abortError;
      },
    });

    await session.run();

    expect(observedSignal?.aborted).toBe(true);
    expect(output.join('')).toContain('正在停止当前任务');
    expect(output.join('')).toContain('当前任务已取消');
  });

  test('ChatSession accepts piped stdin without prompting after readline closes', async () => {
    const calls: Array<{ mode: string; task: string }> = [];
    const output: string[] = [];
    const input = Readable.from(['/plan inspect auth\n', '/exit\n']);
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        output.push(String(chunk));
        callback();
      },
    });
    const session = new ChatSession({
      input,
      output: sink,
      write: (message) => output.push(`${message}\n`),
      runAgent: async ({ mode, task }) => {
        calls.push({ mode, task });
        return { sessionId: 's_pipe', summary: `${mode}:${task}`, events: [] };
      },
    });

    await expect(session.run()).resolves.toBeUndefined();

    expect(calls).toEqual([{ mode: 'plan', task: 'inspect auth' }]);
    expect(output.join('')).toContain('Session: s_pipe');
    expect(output.join('')).toContain('Bye.');
  });

  test('ChatSession shows progress before the agent resolves and strips markdown emphasis from output', async () => {
    const output: string[] = [];
    let sawProgressBeforeResolve = false;
    const session = new ChatSession({
      lines: ['make a page', '/exit'],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      runAgent: async () => {
        sawProgressBeforeResolve = output.join('').includes('处理中');
        return { sessionId: 's_stream', summary: '这是一个 **HTML 页面**。', events: [] };
      },
    });

    await session.run();

    expect(sawProgressBeforeResolve).toBe(true);
    expect(output.join('')).toContain('这是一个 HTML 页面。');
    expect(output.join('')).not.toContain('**');
  });

  test('ChatSession writes assistant deltas from agent events before the final result', async () => {
    const output: string[] = [];
    const session = new ChatSession({
      lines: ['make a page', '/exit'],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      runAgent: async ({ onEvent }) => {
        await onEvent?.({ type: 'assistant_text', content: '先创建 ' });
        await onEvent?.({ type: 'assistant_text', content: '**HTML** 页面。' });
        return { sessionId: 's_delta', summary: '先创建 **HTML** 页面。', events: [] };
      },
    });

    await session.run();

    expect(output.join('')).toContain('先创建 HTML 页面。');
    expect(output.join('')).not.toContain('**');
    expect(output.join('')).toContain('Session: s_delta');
  });

  test('assistant output renderer removes noisy markdown and CJK token spacing', () => {
    const rendered = renderMarkdown('## 🛠 工具集\n你 好 ！ 我 是 A stra ， 可 以 使 用 p npm 和 Node .js。\n**浏览代码**');

    expect(rendered).toContain('工具集');
    expect(rendered.split('\n')[0]).toBe('工具集');
    expect(rendered).toContain('你好！我是 Astra，可以使用 pnpm 和 Node.js。');
    expect(rendered).toContain('浏览代码');
    expect(rendered).not.toContain('##');
    expect(rendered).not.toContain('**');
    expect(rendered).not.toContain('🛠');
  });

  test('ChatSession hides tool-detail progress events while keeping compact run activity', async () => {
    const output: string[] = [];
    const session = new ChatSession({
      lines: ['inspect auth', '/exit'],
      write: (message) => output.push(`${message}\n`),
      writeRaw: (message) => output.push(message),
      runAgent: async ({ onEvent }) => {
        const events: SessionEvent[] = [
          { type: 'context', summary: 'selected auth.ts' },
          { type: 'tool_call', name: 'grep', input: { pattern: 'login' } },
          { type: 'tool_result', isError: false, content: 'auth.ts:1 login' },
        ];
        for (const event of events) await onEvent?.(event);
        return { sessionId: 's_events', summary: 'Done.', events };
      },
    });

    await session.run();

    expect(output.join('')).not.toContain('context selected auth.ts');
    expect(output.join('')).not.toContain('tool grep');
    expect(output.join('')).not.toContain('tool result ok: auth.ts:1 login');
    expect(output.join('')).toContain('Thought for');
    expect(output.join('')).toContain('searched 1 time');
    expect(output.join('')).toContain('Done.');
  });
});

class WriteFileModel implements ModelAdapter {
  name = 'write-file-model';
  private turns = 0;

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    this.turns += 1;
    if (this.turns === 1) {
      yield {
        type: 'tool_call',
        id: 'tool_write',
        name: 'write_file',
        input: { path: 'agent-created.txt', content: 'hello' },
      };
      yield { type: 'message_stop', stopReason: 'tool_calls' };
      return;
    }
    yield { type: 'text_delta', text: 'finished' };
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}
