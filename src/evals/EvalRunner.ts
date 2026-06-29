import { readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { AgentRunner } from '../agent/AgentRunner.js';
import type { ModelAdapter } from '../model/ModelAdapter.js';
import { MockAdapter } from '../model/MockAdapter.js';
import type { SessionMode } from '../session/Session.js';
import { ProcessRunner, type ProcessResult } from '../workspace/ProcessRunner.js';
import { Workspace } from '../workspace/Workspace.js';

export interface EvalTask {
  id: string;
  repo: string;
  prompt: string;
  verify: string;
  mode?: SessionMode;
}

export interface EvalResult {
  id: string;
  sessionId: string;
  summary: string;
  status: 'passed' | 'failed';
  verifyCommand: string;
  verification: ProcessResult;
  traceFile: string;
  error?: string;
}

export interface EvalReport {
  total: number;
  passed: number;
  failed: number;
  results: EvalResult[];
}

export class EvalRunner {
  constructor(
    readonly root: string,
    readonly options: {
      modelFactory?: (task: EvalTask) => ModelAdapter;
      verifyTimeoutSeconds?: number;
    } = {},
  ) {}

  async load(file = 'tests/evals/coding-tasks.yaml'): Promise<EvalTask[]> {
    const raw = await readFile(path.join(this.root, file), 'utf8');
    return ((YAML.parse(raw) as { tasks?: EvalTask[] }).tasks ?? []) as EvalTask[];
  }

  async run(task: EvalTask): Promise<EvalResult> {
    const workspace = new Workspace(path.resolve(this.root, task.repo));
    const model = this.options.modelFactory?.(task) ?? defaultEvalModel(task);
    const result = await new AgentRunner({
      workspace,
      model,
    }).run({ task: task.prompt, mode: task.mode ?? 'act' });
    const verification = await new ProcessRunner(workspace).run(task.verify, this.options.verifyTimeoutSeconds ?? 180);
    const passed = verification.exitCode === 0 && !verification.timedOut;
    return {
      id: task.id,
      sessionId: result.sessionId,
      summary: result.summary,
      status: passed ? 'passed' : 'failed',
      verifyCommand: task.verify,
      verification,
      traceFile: path.join(workspace.root, '.vibe/sessions', `${result.sessionId}.jsonl`),
      error: passed ? undefined : summarizeVerificationFailure(verification),
    };
  }

  async runAll(tasks: EvalTask[]): Promise<EvalReport> {
    const results: EvalResult[] = [];
    for (const task of tasks) {
      results.push(await this.run(task));
    }
    const passed = results.filter((result) => result.status === 'passed').length;
    return {
      total: results.length,
      passed,
      failed: results.length - passed,
      results,
    };
  }
}

function defaultEvalModel(task: EvalTask): ModelAdapter {
  return MockAdapter.forToolLoop([{ id: `eval_${task.id}`, name: 'repo_tree', input: { maxDepth: 3 } }]);
}

function summarizeVerificationFailure(result: ProcessResult): string {
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  if (result.timedOut) return `Verification timed out: ${result.command}`;
  return output.slice(0, 2000) || `Verification failed with exit code ${result.exitCode}`;
}
