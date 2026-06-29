import { ConfigLoader } from '../../config/ConfigLoader.js';
import { inspectSandbox, type SandboxStatus } from '../../sandbox/SandboxStatus.js';
import { SessionStore } from '../../session/SessionStore.js';
import { TestCommandDetector } from '../../workspace/TestCommandDetector.js';
import { Workspace } from '../../workspace/Workspace.js';

export async function buildStatusReport(workspaceRoot: string, options: { sandboxStatus?: SandboxStatus } = {}): Promise<string> {
  const config = await new ConfigLoader(workspaceRoot).load();
  const sessions = await new SessionStore(workspaceRoot).list();
  const detected = await new TestCommandDetector(new Workspace(workspaceRoot)).detect();
  const sandboxStatus = options.sandboxStatus ?? (await inspectSandbox(workspaceRoot, { config: config.sandbox }));

  return [
    'Astra Status',
    '',
    `Workspace: ${workspaceRoot}`,
    `Provider: ${config.model.provider}`,
    `Model: ${config.model.name}`,
    `Permissions: ${config.permissions.mode}`,
    formatSandboxStatus(sandboxStatus),
    `Sessions: ${sessions.length}`,
    `Test command: ${detected?.command ?? 'not detected'}`,
  ].join('\n');
}

function formatSandboxStatus(status: SandboxStatus): string {
  if (status.state === 'disabled') return 'Sandbox: disabled';
  if (status.state === 'enforced') return 'Sandbox: enforced via docker';
  return `Sandbox: unavailable (${status.reason ?? status.message})`;
}
