import { execa, execaCommand } from 'execa';
import { ConfigLoader } from '../config/ConfigLoader.js';
import { buildDockerCommandArgs } from '../sandbox/DockerSandbox.js';
import { inspectSandbox } from '../sandbox/SandboxStatus.js';
import type { Workspace } from './Workspace.js';

export interface ProcessResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  sandboxed?: boolean;
  aborted?: boolean;
}

export interface ProcessRunOptions {
  input?: string;
  signal?: AbortSignal;
}

export class ProcessRunner {
  constructor(readonly workspace: Workspace) {}

  async run(command: string, timeoutSeconds = 180, env: Record<string, string> = {}, options: ProcessRunOptions = {}): Promise<ProcessResult> {
    const config = await new ConfigLoader(this.workspace.root).load();
    if (options.signal?.aborted) return abortedProcessResult(command, config.sandbox.enabled);
    if (config.sandbox.enabled) {
      const status = await inspectSandbox(this.workspace.root, { config: config.sandbox });
      if (status.state !== 'enforced') {
        return {
          command,
          exitCode: 1,
          stdout: '',
          stderr: `Sandbox unavailable: ${status.reason ?? status.message}`,
          timedOut: false,
          sandboxed: true,
        };
      }
      const args = buildDockerCommandArgs({
        config: config.sandbox,
        workspaceRoot: this.workspace.root,
        command,
        env,
      });
      const result = await execa('docker', args, {
        cwd: this.workspace.root,
        input: options.input,
        reject: false,
        timeout: timeoutSeconds * 1000,
        cancelSignal: options.signal,
      }).catch((error: NodeJS.ErrnoException) => ({
        exitCode: error.code === 'ENOENT' ? 127 : 1,
        stdout: '',
        stderr: error.code === 'ENOENT' ? 'docker was not found on PATH' : error instanceof Error ? error.message : String(error),
        timedOut: false,
        isCanceled: isAbortError(error),
      }));
      return {
        command,
        exitCode: result.exitCode ?? 0,
        stdout: result.stdout,
        stderr: result.isCanceled ? 'Process aborted' : result.stderr,
        timedOut: result.timedOut,
        sandboxed: true,
        aborted: Boolean(result.isCanceled),
      };
    }
    const result = await execaCommand(command, {
      cwd: this.workspace.root,
      env,
      input: options.input,
      reject: false,
      timeout: timeoutSeconds * 1000,
      shell: true,
      cancelSignal: options.signal,
    }).catch((error: NodeJS.ErrnoException) => ({
      exitCode: isAbortError(error) ? 130 : error.code === 'ENOENT' ? 127 : 1,
      stdout: '',
      stderr: isAbortError(error) ? 'Process aborted' : error instanceof Error ? error.message : String(error),
      timedOut: false,
      isCanceled: isAbortError(error),
    }));
    return {
      command,
      exitCode: result.exitCode ?? 0,
      stdout: result.stdout,
      stderr: result.isCanceled ? 'Process aborted' : result.stderr,
      timedOut: result.timedOut,
      sandboxed: false,
      aborted: result.isCanceled,
    };
  }
}

function abortedProcessResult(command: string, sandboxed: boolean): ProcessResult {
  return {
    command,
    exitCode: 130,
    stdout: '',
    stderr: 'Process aborted',
    timedOut: false,
    sandboxed,
    aborted: true,
  };
}

function isAbortError(error: unknown): boolean {
  return Boolean(
    typeof error === 'object' &&
      error &&
      ('isCanceled' in error || ('name' in error && String((error as { name?: unknown }).name) === 'AbortError')),
  );
}
