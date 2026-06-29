import path from 'node:path';
import type { SandboxConfig } from './SandboxConfig.js';

export interface DockerCommandInput {
  config: SandboxConfig;
  workspaceRoot: string;
  command: string;
  env?: Record<string, string>;
}

export interface DockerStdioInput {
  config: SandboxConfig;
  workspaceRoot: string;
  cwd: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export function buildDockerCommandArgs(input: DockerCommandInput): string[] {
  return [
    ...baseDockerArgs(input.config, input.workspaceRoot, input.config.workspaceMountPath, input.env),
    input.config.image,
    '/bin/sh',
    '-lc',
    input.command,
  ];
}

export function buildDockerStdioArgs(input: DockerStdioInput): string[] {
  const workdir = toContainerPath(input.workspaceRoot, input.config.workspaceMountPath, input.cwd);
  return [
    ...baseDockerArgs(input.config, input.workspaceRoot, workdir, input.env),
    input.config.image,
    translateExecutable(input.workspaceRoot, input.config.workspaceMountPath, input.command),
    ...input.args.map((arg) => translateArg(input.workspaceRoot, input.config.workspaceMountPath, arg)),
  ];
}

export function toContainerPath(workspaceRoot: string, mountPath: string, hostPath: string): string {
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(hostPath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Sandbox path escapes workspace: ${hostPath}`);
  }
  const relative = path.relative(root, resolved).split(path.sep).join('/');
  return relative ? `${mountPath.replace(/\/$/, '')}/${relative}` : mountPath;
}

function baseDockerArgs(config: SandboxConfig, workspaceRoot: string, workdir: string, env: Record<string, string> = {}): string[] {
  const args = [
    'run',
    '--rm',
    '-i',
    '--network',
    config.network,
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '256',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=64m',
    '--tmpfs',
    '/root:rw,nosuid,nodev,size=64m',
    '--tmpfs',
    '/home/node:rw,nosuid,nodev,size=64m',
    '-v',
    `${path.resolve(workspaceRoot)}:${config.workspaceMountPath}`,
    '-w',
    workdir,
  ];
  if (config.runAsCurrentUser && typeof process.getuid === 'function' && typeof process.getgid === 'function') {
    args.push('--user', `${process.getuid()}:${process.getgid()}`);
  }
  for (const [key, value] of Object.entries(env)) args.push('-e', `${key}=${value}`);
  return args;
}

function translateExecutable(workspaceRoot: string, mountPath: string, command: string): string {
  if (path.isAbsolute(command)) return toContainerPath(workspaceRoot, mountPath, command);
  return command;
}

function translateArg(workspaceRoot: string, mountPath: string, arg: string): string {
  if (path.isAbsolute(arg)) return toContainerPath(workspaceRoot, mountPath, arg);
  return arg;
}
