export interface InstallMetadataCheck {
  id: string;
  status: 'ok' | 'error';
  message: string;
}

export interface InstallMetadataResult {
  ok: boolean;
  checks: InstallMetadataCheck[];
}

export function validatePackageInstallMetadata(pkg: unknown): InstallMetadataResult {
  const value = isRecord(pkg) ? pkg : {};
  const scripts = isRecord(value.scripts) ? value.scripts : {};
  const bin = isRecord(value.bin) ? value.bin : {};
  const engines = isRecord(value.engines) ? value.engines : {};
  const checks: InstallMetadataCheck[] = [
    {
      id: 'bin',
      status: bin.vibe === './dist/index.js' ? 'ok' : 'error',
      message: bin.vibe === './dist/index.js' ? 'bin.vibe points to ./dist/index.js' : 'bin.vibe must point to ./dist/index.js',
    },
    {
      id: 'build-script',
      status: typeof scripts.build === 'string' && scripts.build.includes('tsup') ? 'ok' : 'error',
      message: 'build script must produce dist/index.js',
    },
    {
      id: 'smoke-script',
      status:
        typeof scripts['smoke:deepseek'] === 'string' &&
        typeof scripts['smoke:deepseek-agent'] === 'string' &&
        typeof scripts['smoke:install'] === 'string' &&
        typeof scripts['smoke:custom-tools'] === 'string'
          ? 'ok'
          : 'error',
      message: 'smoke:deepseek, smoke:deepseek-agent, smoke:custom-tools, and smoke:install scripts must be available',
    },
    {
      id: 'node-engine',
      status: typeof engines.node === 'string' && engines.node.includes('>=22') ? 'ok' : 'error',
      message: 'engines.node must require Node 22+',
    },
  ];
  return { ok: checks.every((check) => check.status === 'ok'), checks };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
