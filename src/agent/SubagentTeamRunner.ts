import type { BackgroundTaskStore } from '../tasks/BackgroundTaskStore.js';
import type { SessionEvent } from '../session/Session.js';
import type { ToolDefinition } from '../tools/Tool.js';
import { formatSubagentProfileHint } from './SubagentRegistry.js';
import { SubagentRunner, type SubagentName, type SubagentResult, type SubagentRunInput, type SubagentRunnerOptions } from './SubagentRunner.js';
import { z } from 'zod';

export interface SubagentTeamResult {
  task: string;
  agents: SubagentName[];
  summary: string;
  results: SubagentResult[];
  failed: Array<{ name: SubagentName; error: string }>;
  cancelled: boolean;
  taskId?: string;
  events: SessionEvent[];
}

export interface SubagentTeamRunnerOptions extends SubagentRunnerOptions {
  taskStore?: BackgroundTaskStore;
  runSubagent?: (name: SubagentName, input: SubagentRunInput) => Promise<SubagentResult>;
}

const defaultAgents: SubagentName[] = ['ExploreAgent', 'ReviewAgent', 'TestAgent'];
const SubagentTeamToolInput = z.object({
  task: z.string(),
  agents: z.array(z.string().min(1)).optional(),
});

type SubagentTeamToolInput = z.infer<typeof SubagentTeamToolInput>;

export class SubagentTeamRunner {
  constructor(readonly options: SubagentTeamRunnerOptions = {}) {}

  async runTeam(input: { task: string; agents?: SubagentName[]; signal?: AbortSignal }): Promise<SubagentTeamResult> {
    const agents = input.agents?.length ? input.agents : defaultAgents;
    const parentTask = await this.options.taskStore?.create({
      type: 'workflow',
      title: input.task,
      worker: 'AgentTeam',
      parentSessionId: this.options.parentSessionId,
    });
    const taskId = parentTask?.id;
    const appendParent = async (type: string, message?: string, extra: Record<string, unknown> = {}) => {
      if (taskId) await this.options.taskStore?.appendEvent(taskId, { type, message, ...extra });
    };
    const isCancelled = async () => Boolean(input.signal?.aborted || (taskId && (await this.options.taskStore?.isCancelled(taskId))));
    const childControllers = new Map<SubagentName, AbortController>();
    const cancellationMonitor = this.startCancellationMonitor(isCancelled, childControllers, input.signal);

    await appendParent('agents_start', `Starting ${agents.join(', ')}`, { agents });
    const settled = await Promise.allSettled(
      agents.map(async (name) => {
        const controller = new AbortController();
        childControllers.set(name, controller);
        if (await isCancelled()) controller.abort();
        await appendParent('agent_start', name, { name });
        const result = await this.runSubagent(name, { task: input.task, signal: controller.signal }, taskId);
        if (await isCancelled()) {
          controller.abort();
          await appendParent('agent_cancelled', name, { name });
          return result;
        }
        await appendParent('agent_complete', name, { name, summary: result.summary });
        return result;
      }),
    );
    cancellationMonitor?.();

    const results: SubagentResult[] = [];
    const failed: Array<{ name: SubagentName; error: string }> = [];
    for (const [index, item] of settled.entries()) {
      const name = agents[index];
      if (item.status === 'fulfilled') results.push(item.value);
      else {
        const error = item.reason instanceof Error ? item.reason.message : String(item.reason);
        failed.push({ name, error });
        if (await isCancelled()) await appendParent('agent_cancelled', name, { name, error });
        else await appendParent('agent_failed', name, { name, error });
      }
    }

    if (await isCancelled()) {
      const summary = renderSubagentTeamCancelledSummary(results, failed);
      return {
        task: input.task,
        agents,
        summary,
        results,
        failed,
        cancelled: true,
        taskId,
        events: results.flatMap((result) => result.events),
      };
    }

    const summary = renderSubagentTeamSummary(results, failed);
    if (failed.length > 0) await this.options.taskStore?.fail(taskId!, { summary, error: failed.map((item) => `${item.name}: ${item.error}`).join('\n') });
    else await this.options.taskStore?.complete(taskId!, { summary });

    return {
      task: input.task,
      agents,
      summary,
      results,
      failed,
      cancelled: false,
      taskId,
      events: results.flatMap((result) => result.events),
    };
  }

  private runSubagent(name: SubagentName, input: SubagentRunInput, parentTaskId?: string): Promise<SubagentResult> {
    if (this.options.runSubagent) return this.options.runSubagent(name, input);
    return new SubagentRunner({ ...this.options, parentTaskId }).run(name, input);
  }

  private startCancellationMonitor(
    isCancelled: () => Promise<boolean>,
    childControllers: Map<SubagentName, AbortController>,
    signal?: AbortSignal,
  ): (() => void) | undefined {
    if (!this.options.taskStore && !signal) return undefined;
    const abortChildren = () => {
      for (const controller of childControllers.values()) {
        if (!controller.signal.aborted) controller.abort();
      }
    };
    signal?.addEventListener('abort', abortChildren, { once: true });
    const timer = setInterval(() => {
      void (async () => {
        if (!(await isCancelled())) return;
        abortChildren();
      })();
    }, 50);
    timer.unref?.();
    return () => {
      clearInterval(timer);
      signal?.removeEventListener('abort', abortChildren);
    };
  }
}

export function renderSubagentTeamCancelledSummary(results: SubagentResult[], failed: Array<{ name: SubagentName; error: string }>): string {
  return [
    'Agent team cancelled.',
    '',
    ...results.flatMap((result) => [`${result.name}:`, result.summary, '']),
    ...failed.flatMap((item) => [`${item.name} stopped with error after cancellation: ${item.error}`, '']),
  ]
    .join('\n')
    .trim();
}

export function renderSubagentTeamSummary(results: SubagentResult[], failed: Array<{ name: SubagentName; error: string }>): string {
  return [
    'Agent team completed.',
    '',
    ...results.flatMap((result) => [`${result.name}:`, result.summary, '']),
    ...failed.flatMap((item) => [`${item.name} failed: ${item.error}`, '']),
  ]
    .join('\n')
    .trim();
}

export function createSubagentTeamTool(options: SubagentTeamRunnerOptions): ToolDefinition<SubagentTeamToolInput, SubagentTeamResult> {
  const profileHint = options.subagentProfiles?.length ? ` Available subagents: ${formatSubagentProfileHint(options.subagentProfiles)}` : '';
  return {
    name: 'run_subagents',
    description: `Run a selected team of internal subagents in parallel and aggregate their findings.${profileHint}`,
    inputSchema: SubagentTeamToolInput,
    permission: 'auto',
    readOnly: false,
    async execute(input, ctx) {
      const result = await new SubagentTeamRunner({
        ...options,
        workspace: ctx.workspace,
        parentSessionId: ctx.sessionId,
      }).runTeam({ task: input.task, agents: input.agents, signal: ctx.signal });
      return {
        content: result.summary,
        data: result,
        isError: result.cancelled || result.failed.length > 0,
      };
    },
  };
}
