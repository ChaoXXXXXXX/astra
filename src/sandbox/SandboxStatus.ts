import { execa } from 'execa';
import { ConfigLoader } from '../config/ConfigLoader.js';
import type { SandboxConfig } from './SandboxConfig.js';
import { validateSandboxConfig } from './SandboxConfig.js';

export type SandboxState = 'disabled' | 'enforced' | 'unavailable';

export interface SandboxStatus {
  state: SandboxState;
  provider: 'docker';
  message: string;
  reason?: string;
}

export interface DockerInfoResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface InspectSandboxOptions {
  config?: SandboxConfig;
  runDockerInfo?: () => Promise<DockerInfoResult>;
}

export async function inspectSandbox(workspaceRoot: string, options: InspectSandboxOptions = {}): Promise<SandboxStatus> {
  const config = options.config ?? (await new ConfigLoader(workspaceRoot).load()).sandbox;
  if (!config.enabled) return { state: 'disabled', provider: 'docker', message: 'disabled by config' };
  const configError = validateSandboxConfig(config);
  if (configError) return { state: 'unavailable', provider: 'docker', message: configError, reason: configError };
  const info = await (options.runDockerInfo ?? defaultDockerInfo)().catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return { exitCode: 127, stdout: '', stderr: 'docker was not found on PATH' };
    }
    return { exitCode: 1, stdout: '', stderr: error instanceof Error ? error.message : String(error) };
  });
  if (info.exitCode !== 0) {
    const reason = /not found/i.test(info.stderr)
      ? 'docker was not found on PATH'
      : `Docker daemon is unavailable: ${info.stderr || info.stdout || 'docker info failed'}`;
    return { state: 'unavailable', provider: 'docker', message: `enabled but ${reason}`, reason };
  }
  return { state: 'enforced', provider: 'docker', message: `enforced via docker (${config.image})` };
}

async function defaultDockerInfo(): Promise<DockerInfoResult> {
  const result = await execa('docker', ['info'], { reject: false, timeout: 5000 });
  return { exitCode: result.exitCode ?? 0, stdout: result.stdout, stderr: result.stderr };
}
