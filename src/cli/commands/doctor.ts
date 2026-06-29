import { execa } from 'execa';
import { ConfigLoader } from '../../config/ConfigLoader.js';
import type { VibeConfig } from '../../config/ConfigSchema.js';
import { inspectSandbox, type SandboxStatus } from '../../sandbox/SandboxStatus.js';

export type DoctorStatus = 'ok' | 'warn' | 'error';

export interface DoctorCheck {
  id: string;
  status: DoctorStatus;
  label: string;
  message: string;
}

export interface DoctorResult {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorOptions {
  env?: NodeJS.ProcessEnv;
  nodeVersion?: string;
  commandExists?: (command: string) => Promise<boolean>;
  sandboxStatus?: SandboxStatus;
}

export async function runDoctor(workspaceRoot: string, options: DoctorOptions = {}): Promise<DoctorResult> {
  const env = options.env ?? process.env;
  const checks: DoctorCheck[] = [];
  const commandExists = options.commandExists ?? defaultCommandExists;

  checks.push(checkNodeVersion(options.nodeVersion ?? process.version));

  let config: VibeConfig | undefined;
  try {
    config = await new ConfigLoader(workspaceRoot).load();
    checks.push({ id: 'config', status: 'ok', label: 'Config', message: '.vibe/config.yaml is valid' });
  } catch (error) {
    checks.push({
      id: 'config',
      status: 'error',
      label: 'Config',
      message: error instanceof Error ? error.message : String(error),
    });
  }

  checks.push(checkApiKey(config, env));

  for (const command of ['git', 'rg', 'pnpm']) {
    checks.push({
      id: command,
      label: command,
      status: (await commandExists(command)) ? 'ok' : 'warn',
      message: (await commandExists(command))
        ? `${command} is available`
        : `${command} was not found on PATH; related features may be degraded`,
    });
  }

  checks.push(checkSandbox(options.sandboxStatus ?? (await inspectSandbox(workspaceRoot, config ? { config: config.sandbox } : {}))));

  return { ok: checks.every((check) => check.status !== 'error'), checks };
}

export function formatDoctorReport(result: DoctorResult): string {
  return [
    'Vibe Doctor',
    '',
    ...result.checks.map((check) => `${icon(check.status)} ${check.label}: ${check.message}`),
    '',
    result.ok ? 'Status: ready' : 'Status: action required',
  ].join('\n');
}

function checkNodeVersion(version: string): DoctorCheck {
  const major = Number(version.replace(/^v/, '').split('.')[0]);
  if (major >= 22) {
    return { id: 'node', status: 'ok', label: 'Node', message: `${version} satisfies Node 22+` };
  }
  return { id: 'node', status: 'error', label: 'Node', message: `${version} is too old; Node 22+ is required` };
}

function checkApiKey(config: VibeConfig | undefined, env: NodeJS.ProcessEnv): DoctorCheck {
  if (!config) {
    return { id: 'api_key', status: 'error', label: 'API key', message: 'Cannot check API key until config is valid' };
  }
  if (config.model.provider === 'mock' || config.model.provider === 'local') {
    return { id: 'api_key', status: 'ok', label: 'API key', message: `${config.model.provider} provider does not require an API key` };
  }
  const envName = config.model.apiKeyEnv;
  if (!envName) {
    return { id: 'api_key', status: 'error', label: 'API key', message: 'model.apiKeyEnv is not configured' };
  }
  if (!env[envName]) {
    return { id: 'api_key', status: 'error', label: 'API key', message: `${envName} is not set` };
  }
  return { id: 'api_key', status: 'ok', label: 'API key', message: `${envName} is set` };
}

function checkSandbox(status: SandboxStatus): DoctorCheck {
  if (status.state === 'unavailable') {
    return {
      id: 'sandbox',
      status: 'error',
      label: 'Sandbox',
      message: status.message,
    };
  }
  return {
    id: 'sandbox',
    status: 'ok',
    label: 'Sandbox',
    message: status.message,
  };
}

async function defaultCommandExists(command: string): Promise<boolean> {
  const result = await execa(command, ['--version'], { reject: false }).catch(() => undefined);
  return Boolean(result && result.exitCode === 0);
}

function icon(status: DoctorStatus): string {
  if (status === 'ok') return '[ok]';
  if (status === 'warn') return '[warn]';
  return '[error]';
}
