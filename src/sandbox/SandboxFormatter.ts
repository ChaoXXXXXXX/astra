import type { PermissionMode } from '../permission/PermissionPolicy.js';
import type { ProcessResult } from '../workspace/ProcessRunner.js';
import type { SandboxConfig } from './SandboxConfig.js';
import type { SandboxStatus } from './SandboxStatus.js';

export function formatSandboxProfile(input: {
  config: SandboxConfig;
  permissionMode: PermissionMode;
  status: SandboxStatus;
}): string {
  return [
    'Sandbox',
    `State: ${input.status.state}`,
    `Provider: ${input.status.provider}`,
    `Image: ${input.config.image}`,
    `Permission mode: ${input.permissionMode}`,
    `Network: ${input.config.network}`,
    'Hardening: read-only rootfs, tmpfs /tmp, cap-drop ALL, no-new-privileges, pids-limit 256, explicit env only',
    `Workspace mount: ${input.config.workspaceMountPath}`,
    `Message: ${input.status.message}`,
    '',
    'Quick actions:',
    'sandbox enable   enable Docker sandbox + auto-sandbox permissions',
    'sandbox verify   run an isolated container self-test',
    'sandbox disable  disable Docker sandbox and leave ask mode if auto-sandbox was active',
  ].join('\n');
}

export function formatSandboxVerification(result: ProcessResult): string {
  const stdout = result.stdout;
  const executionOk = result.sandboxed === true && result.exitCode === 0;
  const workspaceOk = stdout.includes('cwd=/workspace') && stdout.includes('workspace=mounted');
  const workspaceWriteOk = stdout.includes('workspace-write=ok') && !stdout.includes('workspace-write=failed');
  const networkOk = stdout.includes('network=isolated') && !stdout.includes('network=reachable');
  const rootfsOk = stdout.includes('rootfs=read-only') && stdout.includes('root-write=blocked') && !stdout.includes('rootfs=writable') && !stdout.includes('root-write=allowed');
  const secretOk = stdout.includes('secret=absent') && !stdout.includes('secret=present');
  const lines = [
    'Sandbox verification',
    `Container execution: ${executionOk ? 'ok' : 'failed'}`,
    `Workspace mount: ${workspaceOk ? 'ok' : 'failed'}`,
    `Workspace write: ${workspaceWriteOk ? 'ok' : 'failed'}`,
    `Network isolation: ${networkOk ? 'ok' : 'failed'}`,
    `Root filesystem: ${rootfsOk ? 'ok' : 'failed'}`,
    `Secret isolation: ${secretOk ? 'ok' : 'failed'}`,
  ];
  if (!executionOk && result.stderr) lines.push(`Error: ${result.stderr}`);
  return lines.join('\n');
}

export function formatSandboxVerificationSkipped(status: SandboxStatus): string {
  return [
    'Sandbox verification',
    `Container execution: skipped (${status.message})`,
    'Workspace mount: skipped',
    'Workspace write: skipped',
    'Network isolation: skipped',
    'Root filesystem: skipped',
    'Secret isolation: skipped',
  ].join('\n');
}

export function sandboxVerificationPassed(report: string): boolean {
  return (
    report.includes('Container execution: ok') &&
    report.includes('Workspace mount: ok') &&
    report.includes('Workspace write: ok') &&
    report.includes('Network isolation: ok') &&
    report.includes('Root filesystem: ok') &&
    report.includes('Secret isolation: ok')
  );
}
