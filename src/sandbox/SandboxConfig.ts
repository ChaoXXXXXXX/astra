import type { VibeConfig } from '../config/ConfigSchema.js';

export type SandboxConfig = VibeConfig['sandbox'];

export function validateSandboxConfig(config: SandboxConfig): string | undefined {
  if (config.provider !== 'docker') return `Sandbox config unsupported: provider=${String(config.provider)} is not supported`;
  if (!config.mountWorkspace) return 'Sandbox config unsupported: mountWorkspace=false is not supported';
  if (!config.workspaceMountPath.startsWith('/')) return 'Sandbox config unsupported: workspaceMountPath must be absolute';
  if (!config.failClosed) return 'Sandbox config unsupported: failClosed=false is not supported';
  return undefined;
}
