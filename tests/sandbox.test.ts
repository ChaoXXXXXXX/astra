import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import YAML from 'yaml';
import { initializeVibeProject } from '../src/cli/commands/init.js';
import { ConfigLoader } from '../src/config/ConfigLoader.js';
import { HookRunner } from '../src/hooks/HookRunner.js';
import { loadAllMcpServers } from '../src/mcp/McpConfig.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { buildDockerCommandArgs, buildDockerStdioArgs, toContainerPath } from '../src/sandbox/DockerSandbox.js';
import { formatSandboxVerification, sandboxVerificationPassed } from '../src/sandbox/SandboxFormatter.js';
import { inspectSandbox } from '../src/sandbox/SandboxStatus.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { loadCustomTools } from '../src/tools/custom/index.js';
import { ProcessRunner } from '../src/workspace/ProcessRunner.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace(prefix = 'vibe-sandbox-') {
  const workspace = await mkdtemp(path.join(tmpdir(), prefix));
  await initializeVibeProject(workspace);
  return workspace;
}

describe('true sandbox support', () => {
  test('config defaults keep sandbox disabled with docker runtime defaults', async () => {
    const workspace = await tempWorkspace();
    const config = await new ConfigLoader(workspace).load();

    expect(config.sandbox).toEqual({
      enabled: false,
      provider: 'docker',
      image: 'node:22-bookworm',
      mountWorkspace: true,
      workspaceMountPath: '/workspace',
      network: 'none',
      runAsCurrentUser: true,
      failClosed: true,
    });
  });

  test('older sandbox config files receive defaulted runtime fields', async () => {
    const workspace = await tempWorkspace();
    const file = path.join(workspace, '.vibe/config.yaml');
    const raw = YAML.parse(await readFile(file, 'utf8')) as any;
    raw.sandbox = {
      enabled: true,
      provider: 'docker',
      image: 'node:22-bookworm',
      mountWorkspace: true,
    };
    await writeFile(file, YAML.stringify(raw), 'utf8');

    const config = await new ConfigLoader(workspace).load();

    expect(config.sandbox.workspaceMountPath).toBe('/workspace');
    expect(config.sandbox.network).toBe('none');
    expect(config.sandbox.runAsCurrentUser).toBe(true);
    expect(config.sandbox.failClosed).toBe(true);
  });

  test('builds docker argv for one-shot shell commands without host shell interpolation', () => {
    const args = buildDockerCommandArgs({
      config: {
        enabled: true,
        provider: 'docker',
        image: 'node:22-bookworm',
        mountWorkspace: true,
        workspaceMountPath: '/workspace',
        network: 'none',
        runAsCurrentUser: false,
        failClosed: true,
      },
      workspaceRoot: '/tmp/project',
      command: 'pwd && echo "$TOKEN"',
      env: { TOKEN: 'abc' },
    });

    expect(args).toEqual([
      'run',
      '--rm',
      '-i',
      '--network',
      'none',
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
      '/tmp/project:/workspace',
      '-w',
      '/workspace',
      '-e',
      'TOKEN=abc',
      'node:22-bookworm',
      '/bin/sh',
      '-lc',
      'pwd && echo "$TOKEN"',
    ]);
  });

  test('docker sandbox args include hardening flags and do not inherit host API keys', () => {
    const originalKey = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = 'sk-secret-from-host';
    try {
      const args = buildDockerCommandArgs({
        config: {
          enabled: true,
          provider: 'docker',
          image: 'node:22-bookworm',
          mountWorkspace: true,
          workspaceMountPath: '/workspace',
          network: 'none',
          runAsCurrentUser: true,
          failClosed: true,
        },
        workspaceRoot: '/tmp/project',
        command: 'env',
      });
      const rendered = args.join('\0');

      expect(args).toEqual(
        expect.arrayContaining([
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
          '--pids-limit',
          '256',
          '--read-only',
          '--tmpfs',
          '/tmp:rw,nosuid,nodev,size=64m',
        ]),
      );
      expect(rendered).not.toContain('DEEPSEEK_API_KEY');
      expect(rendered).not.toContain('sk-secret-from-host');
    } finally {
      if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = originalKey;
    }
  });

  test('sandbox verification requires writable workspace and blocked root filesystem writes', () => {
    const passing = formatSandboxVerification({
      command: 'verify',
      exitCode: 0,
      stdout: ['cwd=/workspace', 'workspace=mounted', 'workspace-write=ok', 'network=isolated', 'rootfs=read-only', 'root-write=blocked', 'secret=absent'].join('\n'),
      stderr: '',
      timedOut: false,
      sandboxed: true,
    });
    const missingBehavior = formatSandboxVerification({
      command: 'verify',
      exitCode: 0,
      stdout: ['cwd=/workspace', 'workspace=mounted', 'network=isolated', 'rootfs=read-only', 'secret=absent'].join('\n'),
      stderr: '',
      timedOut: false,
      sandboxed: true,
    });

    expect(passing).toContain('Workspace write: ok');
    expect(passing).toContain('Root filesystem: ok');
    expect(sandboxVerificationPassed(passing)).toBe(true);
    expect(missingBehavior).toContain('Workspace write: failed');
    expect(missingBehavior).toContain('Root filesystem: failed');
    expect(sandboxVerificationPassed(missingBehavior)).toBe(false);
  });

  test('maps workspace paths into docker stdio server args and rejects external absolute paths', () => {
    const config = {
      enabled: true,
      provider: 'docker' as const,
      image: 'node:22-bookworm',
      mountWorkspace: true,
      workspaceMountPath: '/workspace',
      network: 'none' as const,
      runAsCurrentUser: false,
      failClosed: true,
    };

    expect(toContainerPath('/tmp/project', '/workspace', '/tmp/project/.vibe/plugins/p/mcp.js')).toBe(
      '/workspace/.vibe/plugins/p/mcp.js',
    );
    expect(() => toContainerPath('/tmp/project', '/workspace', '/tmp/other/mcp.js')).toThrow('Sandbox path escapes workspace');
    expect(
      buildDockerStdioArgs({
        config,
        workspaceRoot: '/tmp/project',
        cwd: '/tmp/project/.vibe/plugins/p',
        command: 'node',
        args: ['/tmp/project/.vibe/plugins/p/mcp.js'],
        env: {},
      }),
    ).toContain('/workspace/.vibe/plugins/p/mcp.js');
  });

  test('inspects disabled, enforced, and unavailable sandbox states', async () => {
    const disabled = await inspectSandbox('/tmp/project', {
      config: {
        enabled: false,
        provider: 'docker',
        image: 'node:22-bookworm',
        mountWorkspace: true,
        workspaceMountPath: '/workspace',
        network: 'none',
        runAsCurrentUser: true,
        failClosed: true,
      },
      runDockerInfo: async () => ({ exitCode: 0, stdout: 'ok', stderr: '' }),
    });
    const enforced = await inspectSandbox('/tmp/project', {
      config: {
        enabled: true,
        provider: 'docker',
        image: 'node:22-bookworm',
        mountWorkspace: true,
        workspaceMountPath: '/workspace',
        network: 'none',
        runAsCurrentUser: true,
        failClosed: true,
      },
      runDockerInfo: async () => ({ exitCode: 0, stdout: 'ok', stderr: '' }),
    });
    const unavailable = await inspectSandbox('/tmp/project', {
      config: {
        enabled: true,
        provider: 'docker',
        image: 'node:22-bookworm',
        mountWorkspace: true,
        workspaceMountPath: '/workspace',
        network: 'none',
        runAsCurrentUser: true,
        failClosed: true,
      },
      runDockerInfo: async () => ({ exitCode: 1, stdout: '', stderr: 'Cannot connect to Docker daemon' }),
    });

    expect(disabled.state).toBe('disabled');
    expect(enforced.state).toBe('enforced');
    expect(unavailable).toMatchObject({ state: 'unavailable', reason: expect.stringContaining('Docker daemon') });
  });

  test('ProcessRunner uses docker when sandbox is enabled and preserves command result shape', async () => {
    const workspace = await tempWorkspace();
    const bin = path.join(workspace, 'bin');
    const log = path.join(workspace, 'docker-args.json');
    await mkdir(bin);
    await writeFile(
      path.join(bin, 'docker'),
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));
if (process.argv[2] === 'info') process.exit(0);
console.log('sandboxed output');
`,
    );
    await chmod(path.join(bin, 'docker'), 0o755);
    await new ConfigLoader(workspace).set('sandbox.enabled', 'true');
    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const result = await new ProcessRunner(new Workspace(workspace)).run('echo host should not run', 30, { TOKEN: 'abc' });
      const dockerArgs = JSON.parse(await readFile(log, 'utf8')) as string[];

      expect(result).toMatchObject({ exitCode: 0, stdout: 'sandboxed output', sandboxed: true });
      expect(dockerArgs).toEqual(expect.arrayContaining(['run', '--network', 'none', '-e', 'TOKEN=abc', '/bin/sh', '-lc']));
      expect(dockerArgs).toContain('echo host should not run');
    } finally {
      process.env.PATH = originalPath;
    }
  });

  test('ProcessRunner fails closed when sandbox is enabled but docker is unavailable', async () => {
    const workspace = await tempWorkspace();
    const bin = path.join(workspace, 'bin-unavailable');
    await mkdir(bin);
    await writeFile(
      path.join(bin, 'docker'),
      `#!/usr/bin/env node
if (process.argv[2] === 'info') {
  console.error('Cannot connect to Docker daemon');
  process.exit(1);
}
console.log('docker run should not execute');
`,
    );
    await chmod(path.join(bin, 'docker'), 0o755);
    await new ConfigLoader(workspace).set('sandbox.enabled', 'true');
    const originalPath = process.env.PATH;
    process.env.PATH = `${bin}:${originalPath ?? ''}`;
    try {
      const result = await new ProcessRunner(new Workspace(workspace)).run('echo should not run', 30);

      expect(result.exitCode).not.toBe(0);
      expect(result.sandboxed).toBe(true);
      expect(result.stderr).toContain('Sandbox unavailable');
      expect(result.stdout).not.toContain('docker run should not execute');
    } finally {
      process.env.PATH = originalPath;
    }
  });

  test('run_command honors an aborted tool signal before launching a process', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const controller = new AbortController();
    controller.abort();

    const result = await registry.get('run_command').execute(
      { command: 'node -e "console.log(\\"late\\")"', timeoutSeconds: 5 },
      { workspace, signal: controller.signal } as any,
    );

    expect(result.isError).toBe(true);
    expect(result.content).toContain('aborted');
    expect(result.content).not.toContain('late');
  });

  test('auto-sandbox asks for host file edits and only allows sandboxable tools when enforced', () => {
    const enforcedGuard = new PermissionGuard({ mode: 'auto-sandbox', sandboxStatus: { state: 'enforced' } });
    const disabledGuard = new PermissionGuard({ mode: 'auto-sandbox', sandboxStatus: { state: 'disabled' } });

    expect(enforcedGuard.checkTool({ name: 'write_file', permission: 'ask', readOnly: false }).decision).toBe('ask');
    expect(enforcedGuard.checkTool({ name: 'run_command', permission: 'ask', readOnly: false, sandboxable: true }).decision).toBe(
      'allow',
    );
    expect(disabledGuard.checkTool({ name: 'run_command', permission: 'ask', readOnly: false, sandboxable: true }).decision).toBe(
      'ask',
    );
    expect(enforcedGuard.checkTool({ name: 'git_commit', permission: 'ask', readOnly: false }).decision).toBe('ask');
  });

  test('custom shell tools execute through sandbox-aware ProcessRunner', async () => {
    const workspace = await tempWorkspace();
    await writeFile(
      path.join(workspace, '.vibe/tools.yaml'),
      [
        'tools:',
        '  - name: sandbox_shell_echo',
        '    type: shell',
        '    permission: ask',
        '    readOnly: false',
        '    command: echo {{value}}',
        '    inputSchema:',
        '      type: object',
        '      properties:',
        '        value:',
        '          type: string',
        '      required: [value]',
        '',
      ].join('\n'),
    );
    const registry = createBuiltinToolRegistry(new Workspace(workspace));
    await loadCustomTools(new Workspace(workspace), registry);
    const tool = registry.get('sandbox_shell_echo');

    expect(tool.sandboxable).toBe(true);
  });

  test('command hooks execute through sandbox-aware ProcessRunner and keep stdin payload behavior', async () => {
    const workspace = await tempWorkspace();
    await writeFile(
      path.join(workspace, 'hook.js'),
      [
        'let input = "";',
        'process.stdin.on("data", (chunk) => { input += chunk; });',
        'process.stdin.on("end", () => {',
        '  const payload = JSON.parse(input);',
        '  const denied = payload.command.includes("deny-me");',
        '  console.log(JSON.stringify({ decision: denied ? "deny" : "allow", message: payload.command }));',
        '});',
        '',
      ].join('\n'),
    );
    await writeFile(
      path.join(workspace, '.vibe/hooks.yaml'),
      ['hooks:', '  PreCommand:', '    - matcher: ".*"', '      type: command', '      command: node hook.js', ''].join('\n'),
    );

    const allow = await new HookRunner(workspace).run('PreCommand', { command: 'echo ok' });
    const deny = await new HookRunner(workspace).run('PreCommand', { command: 'deny-me' });

    expect(allow.decision).toBe('allow');
    expect(deny).toMatchObject({ decision: 'deny', message: 'deny-me', matched: true });
  });

  test('MCP servers loaded through unified config carry workspace sandbox config', async () => {
    const workspace = await tempWorkspace();
    await new ConfigLoader(workspace).set('sandbox.enabled', 'true');
    await writeFile(
      path.join(workspace, '.vibe/mcp.json'),
      JSON.stringify({
        servers: {
          echo: {
            enabled: true,
            command: 'node',
            args: ['mcp/echo-server.mjs'],
            permission: 'ask',
            readOnly: false,
          },
        },
      }),
    );

    const servers = await loadAllMcpServers(new Workspace(workspace));

    expect(servers[0]).toMatchObject({
      name: 'echo',
      workspaceRoot: workspace,
      sandbox: expect.objectContaining({ enabled: true, image: 'node:22-bookworm' }),
    });
  });

  test('docker stdio args for MCP use container cwd and translated workspace args', () => {
    const args = buildDockerStdioArgs({
      config: {
        enabled: true,
        provider: 'docker',
        image: 'node:22-bookworm',
        mountWorkspace: true,
        workspaceMountPath: '/workspace',
        network: 'none',
        runAsCurrentUser: false,
        failClosed: true,
      },
      workspaceRoot: '/tmp/project',
      cwd: '/tmp/project/.vibe/plugins/echo',
      command: 'node',
      args: ['/tmp/project/.vibe/plugins/echo/mcp/server.mjs'],
      env: { A: 'B' },
    });

    expect(args).toEqual(expect.arrayContaining(['-w', '/workspace/.vibe/plugins/echo', '-e', 'A=B', 'node:22-bookworm', 'node']));
    expect(args).toContain('/workspace/.vibe/plugins/echo/mcp/server.mjs');
  });
});
