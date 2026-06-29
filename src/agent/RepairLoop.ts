import type { ModelMessage } from '../model/ModelAdapter.js';
import type { SessionEvent, SessionMode } from '../session/Session.js';
import type { ProcessResult } from '../workspace/ProcessRunner.js';
import { ProcessRunner } from '../workspace/ProcessRunner.js';
import { TestCommandDetector } from '../workspace/TestCommandDetector.js';
import type { Workspace } from '../workspace/Workspace.js';

export interface TestFailureSummaryInput extends ProcessResult {
  modifiedFiles?: string[];
}

export type VerificationResult =
  | { status: 'skipped'; reason: string }
  | { status: 'passed'; command: string; summary: string }
  | { status: 'failed'; command: string; summary: string; canRepair: boolean; round?: number };

export interface VerifyIfNeededInput {
  mode: SessionMode;
  mutatingToolRan: boolean;
  modifiedFiles?: string[];
  messages: ModelMessage[];
  appendEvent: (event: SessionEvent) => Promise<void>;
}

export interface RepairLoopOptions {
  enabled?: boolean;
  maxRepairRounds?: number;
  commandTimeoutSeconds?: number;
}

export class RepairLoop {
  private repairRounds = 0;

  constructor(
    readonly workspace: Workspace,
    readonly options: RepairLoopOptions = {},
  ) {}

  shouldContinue(round: number, passed: boolean): boolean {
    return !passed && round < (this.options.maxRepairRounds ?? 3);
  }

  async verifyIfNeeded(input: VerifyIfNeededInput): Promise<VerificationResult> {
    if (this.options.enabled === false) return { status: 'skipped', reason: 'verification disabled' };
    if (input.mode === 'plan') return { status: 'skipped', reason: 'plan mode does not run verification' };
    if (!input.mutatingToolRan) return { status: 'skipped', reason: 'no mutating tool ran' };
    const detected = await new TestCommandDetector(this.workspace).detect();
    if (!detected) {
      await input.appendEvent({ type: 'verification', status: 'skipped', reason: 'No test command detected' });
      return { status: 'skipped', reason: 'No test command detected' };
    }

    const result = await new ProcessRunner(this.workspace).run(
      detected.command,
      this.options.commandTimeoutSeconds ?? 180,
    );
    await input.appendEvent({
      type: 'command',
      command: result.command,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stdout: trimOutput(result.stdout),
      stderr: trimOutput(result.stderr),
    });

    if (result.exitCode === 0 && !result.timedOut) {
      const summary = `Verification passed: ${result.command}`;
      await input.appendEvent({ type: 'verification', status: 'passed', command: result.command, summary });
      input.messages.push({ role: 'user', content: summary });
      return { status: 'passed', command: result.command, summary };
    }

    const summary = summarizeTestFailure({ ...result, modifiedFiles: input.modifiedFiles });
    await input.appendEvent({
      type: 'verification',
      status: 'failed',
      command: result.command,
      summary,
    });
    const maxRepairRounds = this.options.maxRepairRounds ?? 3;
    if (this.repairRounds < maxRepairRounds) {
      this.repairRounds += 1;
      await input.appendEvent({ type: 'repair_round', round: this.repairRounds, summary });
      input.messages.push({
        role: 'user',
        content: `Verification failed. Repair the smallest relevant change and rerun verification.\n\n${summary}`,
      });
      return { status: 'failed', command: result.command, summary, canRepair: true, round: this.repairRounds };
    }
    input.messages.push({
      role: 'user',
      content: `Verification failed and maximum repair rounds were reached.\n\n${summary}`,
    });
    return { status: 'failed', command: result.command, summary, canRepair: false };
  }
}

export function summarizeTestFailure(input: TestFailureSummaryInput): string {
  const combined = [input.stdout, input.stderr].filter(Boolean).join('\n');
  const important = combined
    .split('\n')
    .filter((line) => isImportantFailureLine(line))
    .slice(0, 20);
  return [
    `Command: ${input.command}`,
    `Exit code: ${input.exitCode}`,
    input.timedOut ? 'Timed out: true' : undefined,
    input.modifiedFiles?.length ? `Modified files: ${input.modifiedFiles.join(', ')}` : undefined,
    'Failure summary:',
    ...(important.length > 0 ? important : combined.split('\n').filter(Boolean).slice(-20)),
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function isImportantFailureLine(line: string): boolean {
  return (
    /\b(error|fail|failed|assert|expected|actual|exception)\b/i.test(line) ||
    /\b[A-Za-z0-9_./-]+\.(?:js|ts|tsx|jsx|java|py|go|rs):\d+(?::\d+)?\b/.test(line) ||
    line.includes(' at file://')
  );
}

function trimOutput(output: string, max = 8000): string {
  if (output.length <= max) return output;
  return `${output.slice(0, Math.floor(max / 2))}\n... output truncated ...\n${output.slice(-Math.floor(max / 2))}`;
}
