import { access, chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { describe, expect, test } from 'vitest';
import { buildStatusReport } from '../src/cli/commands/status.js';
import { initializeVibeProject } from '../src/cli/commands/init.js';
import { formatDoctorReport, runDoctor } from '../src/cli/commands/doctor.js';
import { ConfigLoader } from '../src/config/ConfigLoader.js';
import { SessionStore } from '../src/session/SessionStore.js';
import { CheckpointManager } from '../src/workspace/CheckpointManager.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-cli-product-'));
  await initializeVibeProject(workspace);
  return workspace;
}

describe('stage 10 CLI productization', () => {
  test('doctor reports config, runtime, tool availability, and missing API key without leaking secrets', async () => {
    const workspace = await tempWorkspace();
    const result = await runDoctor(workspace, {
      env: {},
      nodeVersion: 'v22.1.0',
      commandExists: async (command) => ['git', 'rg', 'pnpm'].includes(command),
    });
    const report = formatDoctorReport(result);

    expect(result.ok).toBe(false);
    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'node', status: 'ok' }),
        expect.objectContaining({ id: 'config', status: 'ok' }),
        expect.objectContaining({ id: 'api_key', status: 'error' }),
        expect.objectContaining({ id: 'git', status: 'ok' }),
        expect.objectContaining({ id: 'rg', status: 'ok' }),
        expect.objectContaining({ id: 'pnpm', status: 'ok' }),
      ]),
    );
    expect(report).toContain('DEEPSEEK_API_KEY is not set');
    expect(report).not.toContain('sk-');
  });

  test('doctor treats mock and local providers as ready without API keys', async () => {
    const workspace = await tempWorkspace();
    const loader = new ConfigLoader(workspace);
    await loader.set('model.provider', 'mock');
    await loader.set('model.name', 'mock-agent');

    const result = await runDoctor(workspace, {
      env: {},
      nodeVersion: 'v22.1.0',
      commandExists: async () => true,
    });

    expect(result.checks.find((check) => check.id === 'api_key')?.status).toBe('ok');
    expect(result.ok).toBe(true);
  });

  test('doctor and status expose actual sandbox state', async () => {
    const workspace = await tempWorkspace();
    const doctor = await runDoctor(workspace, {
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      nodeVersion: 'v22.1.0',
      commandExists: async () => true,
      sandboxStatus: { state: 'disabled', provider: 'docker', message: 'disabled by config' },
    });

    expect(doctor.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'sandbox', status: 'ok', message: 'disabled by config' }),
      ]),
    );
    expect(formatDoctorReport(doctor)).toContain('disabled by config');
    expect(await buildStatusReport(workspace, { sandboxStatus: { state: 'disabled', provider: 'docker', message: 'disabled by config' } })).toContain(
      'Sandbox: disabled',
    );
  });

  test('doctor fails when sandbox is enabled but unavailable', async () => {
    const workspace = await tempWorkspace();
    const doctor = await runDoctor(workspace, {
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      nodeVersion: 'v22.1.0',
      commandExists: async () => true,
      sandboxStatus: {
        state: 'unavailable',
        provider: 'docker',
        message: 'enabled but Docker daemon is unavailable: cannot connect',
        reason: 'Docker daemon is unavailable: cannot connect',
      },
    });

    expect(doctor.ok).toBe(false);
    expect(doctor.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'sandbox', status: 'error' })]));
  });

  test('status report summarizes workspace, model, sessions, and test command', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);
    await store.create({ task: 'status task', mode: 'plan', model: 'mock' });

    const report = await buildStatusReport(workspace);

    expect(report).toContain('Astra Status');
    expect(report).toContain(`Workspace: ${workspace}`);
    expect(report).toContain('Provider: openaiCompat');
    expect(report).toContain('Sessions: 1');
    expect(report).toContain('Sandbox: disabled');
  });

  test('context --json exposes selected files and context usage without creating a session', async () => {
    const workspace = await tempWorkspace();
    await mkdir(path.join(workspace, 'src/auth'), { recursive: true });
    await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    await writeFile(path.join(workspace, 'src/auth/AuthService.ts'), 'export function login(name: string) { return name.trim(); }\n');

    const result = await execa(
      path.join(process.cwd(), 'node_modules/.bin/tsx'),
      [path.join(process.cwd(), 'src/cli/index.ts'), 'context', 'fix auth login', '--json'],
      {
        cwd: workspace,
        env: { DEEPSEEK_API_KEY: 'sk-test' },
        reject: false,
      },
    );
    const parsed = JSON.parse(result.stdout);
    const sessions = await new SessionStore(workspace).list();

    expect(result.exitCode).toBe(0);
    expect(parsed.files).toContain('src/auth/AuthService.ts');
    expect(parsed.buildReport.selectedFiles.some((file: { path: string }) => file.path === 'src/auth/AuthService.ts')).toBe(true);
    expect(parsed.buildReport.usage.estimatedTokensAfter).toBeGreaterThan(0);
    expect(parsed.buildReport.compactSummary).toEqual(expect.objectContaining({ created: expect.any(Boolean) }));
    expect(sessions).toHaveLength(0);
  });

  test('models list prints primary and fallback models', async () => {
    const workspace = await tempWorkspace();
    const loader = new ConfigLoader(workspace);
    await loader.set('model.provider', 'mock');
    await loader.set('model.name', 'mock-primary');
    await loader.set('fallbackModels', [{ provider: 'mock', name: 'mock-fallback' }]);

    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'models', 'list'], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('primary');
    expect(result.stdout).toContain('fallback');
    expect(result.stdout).toContain('mock-primary');
    expect(result.stdout).toContain('mock-fallback');
  });

  test('cost --json aggregates a session model usage event', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);
    const session = await store.create({ task: 'cost report', mode: 'act', model: 'mock' });
    await store.append(session.id, {
      type: 'model_usage',
      provider: 'mock',
      model: 'mock',
      usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 },
      cost: { currency: 'USD', inputCost: 0.001, outputCost: 0.004, totalCost: 0.005 },
    });

    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'cost', session.id, '--json'], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });
    const parsed = JSON.parse(result.stdout);

    expect(result.exitCode).toBe(0);
    expect(parsed.totalTokens).toBe(3000);
    expect(parsed.totalCost).toBe(0.005);
  });

  test('ConfigLoader reads nested values and rejects unknown config paths', async () => {
    const workspace = await tempWorkspace();
    const loader = new ConfigLoader(workspace);

    expect(await loader.get('model.provider')).toBe('openaiCompat');
    await loader.set('verification.maxRepairRounds', '5');
    expect(await loader.get('verification.maxRepairRounds')).toBe(5);
    await expect(loader.set('model.unknownProviderFlag', 'true')).rejects.toThrow('Unknown config key');
  });

  test('SessionStore exports trace JSON with metadata and events', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);
    const session = await store.create({ task: 'inspect auth', mode: 'plan', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'inspect auth' });
    await store.append(session.id, { type: 'final', summary: 'done' });

    const trace = await store.exportTraceJson(session.id);

    expect(trace.session.id).toBe(session.id);
    expect(trace.session.task).toBe('inspect auth');
    expect(trace.events.map((event) => event.type)).toEqual(['session_start', 'user', 'final']);
  });

  test('sessions CLI can clean, rename, and remove local session records', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);
    const completed = await store.create({ task: 'done session', mode: 'act', model: 'mock' });
    await store.append(completed.id, { type: 'user', content: 'done session' });
    await store.append(completed.id, { type: 'final', summary: 'done' });
    const open = await store.create({ task: 'open session', mode: 'act', model: 'mock' });
    await store.append(open.id, { type: 'user', content: 'open session' });

    const clean = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'sessions', 'clean'], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });
    expect(clean.exitCode).toBe(0);
    expect(clean.stdout).toContain(`Removed 1 completed session`);
    await expect(store.load(completed.id)).rejects.toThrow(`Session not found: ${completed.id}`);

    const rename = await execa(
      path.join(process.cwd(), 'node_modules/.bin/tsx'),
      [path.join(process.cwd(), 'src/cli/index.ts'), 'sessions', 'rename', open.id, 'Auth', 'follow-up'],
      {
        cwd: workspace,
        env: { DEEPSEEK_API_KEY: 'sk-test' },
        reject: false,
      },
    );
    expect(rename.exitCode).toBe(0);
    expect(rename.stdout).toContain(`Renamed session ${open.id} to Auth follow-up`);
    expect((await store.load(open.id)).name).toBe('Auth follow-up');

    const remove = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'sessions', 'rm', open.id], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });
    expect(remove.exitCode).toBe(0);
    expect(remove.stdout).toContain(`Removed session ${open.id}`);
    expect(await store.list()).toHaveLength(0);
  });

  test('SessionStore reports a friendly error for missing sessions', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);

    await expect(store.load('missing-session')).rejects.toThrow('Session not found: missing-session');
  });

  test('resume --json exposes rehydrated continuation state', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);
    const session = await store.create({ task: 'resume json', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'resume json' });
    await store.append(session.id, { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'x' } });

    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'resume', session.id, '--json'], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });
    const parsed = JSON.parse(result.stdout);

    expect(result.exitCode).toBe(0);
    expect(parsed.recovery.resumePoint).toBe('pending_tool_call');
    expect(parsed.rehydrated.pendingToolCalls).toHaveLength(1);
    expect(parsed.resumePrompt).toContain('Continue the interrupted session');
  });

  test('resume --continue refuses completed sessions without force', async () => {
    const workspace = await tempWorkspace();
    const store = new SessionStore(workspace);
    const session = await store.create({ task: 'done resume', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'done resume' });
    await store.append(session.id, { type: 'final', summary: 'done' });

    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'resume', session.id, '--continue'], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Session is not continuable');
  });

  test('bare vibe starts natural-language chat and auto-initializes the project', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-bare-chat-'));
    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts')], {
      cwd: workspace,
      input: '/exit\n',
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('直接描述你想改什么');
    expect(result.stdout).not.toContain('Usage: vibe');
    await expect(access(path.join(workspace, '.vibe/config.yaml'))).resolves.toBeUndefined();
  });

  test('tui command starts the product workbench and exits cleanly from piped input', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-tui-'));
    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'tui'], {
      cwd: workspace,
      input: '/exit\n',
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Astra Dashboard');
    expect(result.stdout).toContain('/help');
    expect(result.stdout).toContain('Bye.');
  });

  test('tasks, permissions, and memory control commands expose empty local panels', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-platform-controls-'));
    await initializeVibeProject(workspace);

    const cli = path.join(process.cwd(), 'src/cli/index.ts');
    const tsx = path.join(process.cwd(), 'node_modules/.bin/tsx');
    const env = { DEEPSEEK_API_KEY: 'sk-test' };

    const tasks = await execa(tsx, [cli, 'tasks', 'list'], { cwd: workspace, env, reject: false });
    const permissions = await execa(tsx, [cli, 'permissions', 'list'], { cwd: workspace, env, reject: false });
    const memory = await execa(tsx, [cli, 'memory', 'list'], { cwd: workspace, env, reject: false });

    expect(tasks.exitCode).toBe(0);
    expect(tasks.stdout).toContain('Tasks: none');
    expect(permissions.exitCode).toBe(0);
    expect(permissions.stdout).toContain('Permission rules: none');
    expect(memory.exitCode).toBe(0);
    expect(memory.stdout).toContain('Memory: none');
  });

  test('agents profiles lists built-in and project-defined subagents', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-agent-profiles-'));
    await initializeVibeProject(workspace);
    await mkdir(path.join(workspace, '.vibe/agents'), { recursive: true });
    await writeFile(path.join(workspace, '.vibe/agents/SecurityAgent.md'), 'Inspect security-sensitive changes.\n');

    const result = await execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), 'agents', 'profiles'], {
      cwd: workspace,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
      reject: false,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Subagent Profiles');
    expect(result.stdout).toContain('ExploreAgent');
    expect(result.stdout).toContain('SecurityAgent');
    expect(result.stdout).toContain('project');
  });

  test('bare CLI supports @SubagentName mention syntax for focused subagent runs', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-agent-mention-'));
    await initializeVibeProject(workspace);
    await new ConfigLoader(workspace).set('model.provider', 'mock');
    await new ConfigLoader(workspace).set('model.name', 'mock-agent');

    const result = await execa(
      path.join(process.cwd(), 'node_modules/.bin/tsx'),
      [path.join(process.cwd(), 'src/cli/index.ts'), '@ReviewAgent', 'inspect', 'auth'],
      {
        cwd: workspace,
        env: { DEEPSEEK_API_KEY: 'sk-test' },
        reject: false,
      },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Agent team completed.');
    expect(result.stdout).toContain('ReviewAgent:');
  });

  test('checkpoints CLI lists, shows, and restores workspace checkpoints', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-cli-checkpoints-'));
    await initializeVibeProject(workspace);
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await writeFile(path.join(workspace, 'src/app.ts'), 'export const value = 1;\n');
    const checkpoint = await new CheckpointManager(new Workspace(workspace)).createWorkspace('before test restore', 's_cli');
    await writeFile(path.join(workspace, 'src/app.ts'), 'export const value = 2;\n');
    await writeFile(path.join(workspace, 'src/new.ts'), 'export const fresh = true;\n');

    const cli = path.join(process.cwd(), 'src/cli/index.ts');
    const tsx = path.join(process.cwd(), 'node_modules/.bin/tsx');
    const env = { DEEPSEEK_API_KEY: 'sk-test' };
    const list = await execa(tsx, [cli, 'checkpoints', 'list'], { cwd: workspace, env, reject: false });
    const show = await execa(tsx, [cli, 'checkpoints', 'show', checkpoint.id], { cwd: workspace, env, reject: false });
    const diff = await execa(tsx, [cli, 'checkpoints', 'diff', 'latest'], { cwd: workspace, env, reject: false });
    const undoPreview = await execa(tsx, [cli, 'undo', '--preview'], { cwd: workspace, env, reject: false });
    const restore = await execa(tsx, [cli, 'checkpoints', 'restore', 'latest'], { cwd: workspace, env, reject: false });

    expect(list.exitCode).toBe(0);
    expect(list.stdout).toContain('Checkpoints');
    expect(list.stdout).toContain(checkpoint.id);
    expect(show.exitCode).toBe(0);
    expect(show.stdout).toContain('before test restore');
    expect(show.stdout).toContain('src/app.ts');
    expect(diff.exitCode).toBe(0);
    expect(diff.stdout).toContain('Checkpoint Restore Preview');
    expect(diff.stdout).toContain('restore\tsrc/app.ts');
    expect(diff.stdout).toContain('remove\tsrc/new.ts');
    expect(undoPreview.exitCode).toBe(0);
    expect(undoPreview.stdout).toContain('Checkpoint Restore Preview');
    expect(undoPreview.stdout).toContain('restore\tsrc/app.ts');
    expect(restore.exitCode).toBe(0);
    expect(restore.stdout).toContain(`Restored checkpoint ${checkpoint.id}`);
    expect(await readFile(path.join(workspace, 'src/app.ts'), 'utf8')).toBe('export const value = 1;\n');
    await expect(access(path.join(workspace, 'src/new.ts'))).rejects.toMatchObject({ code: 'ENOENT' });

    await writeFile(path.join(workspace, 'src/app.ts'), 'export const value = 3;\n');
    const undo = await execa(tsx, [cli, 'undo'], { cwd: workspace, env, reject: false });

    expect(undo.exitCode).toBe(0);
    expect(undo.stdout).toContain(`Restored checkpoint ${checkpoint.id}`);
    expect(await readFile(path.join(workspace, 'src/app.ts'), 'utf8')).toBe('export const value = 1;\n');
  });

  test('permissions trust and safe profiles work from the regular CLI', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-cli-permission-profiles-'));
    await initializeVibeProject(workspace);

    const cli = path.join(process.cwd(), 'src/cli/index.ts');
    const tsx = path.join(process.cwd(), 'node_modules/.bin/tsx');
    const env = { DEEPSEEK_API_KEY: 'sk-test' };

    const profile = await execa(tsx, [cli, 'permissions'], { cwd: workspace, env, reject: false });
    const trust = await execa(tsx, [cli, 'permissions', 'trust'], { cwd: workspace, env, reject: false });
    const trustedConfig = await new ConfigLoader(workspace).load();
    const safe = await execa(tsx, [cli, 'permissions', 'safe'], { cwd: workspace, env, reject: false });
    const safeConfig = await new ConfigLoader(workspace).load();

    expect(profile.exitCode).toBe(0);
    expect(profile.stdout).toContain('Permission Profile');
    expect(profile.stdout).toContain('Mode: ask');

    expect(trust.exitCode).toBe(0);
    expect(trustedConfig.permissions.mode).toBe('yolo');
    expect(trust.stdout).toContain('Mode: yolo');
    expect(trust.stdout).toContain('delete_file\tallow\t*');
    expect(trust.stdout).toContain('High trust');

    expect(safe.exitCode).toBe(0);
    expect(safeConfig.permissions.mode).toBe('ask');
    expect(safe.stdout).toContain('Mode: ask');
    expect(safe.stdout).toContain('Permission rules: none');
  });

  test('sandbox enable status and disable manage the docker sandbox profile from the regular CLI', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-cli-sandbox-profile-'));
    await initializeVibeProject(workspace);
    const bin = path.join(workspace, 'bin');
    await mkdir(bin);
    await writeFile(
      path.join(bin, 'docker'),
      `#!/usr/bin/env node
if (process.argv[2] === 'info') process.exit(0);
const rendered = process.argv.slice(2).join('\\0');
console.log('cwd=/workspace');
console.log('workspace=mounted');
console.log('workspace-write=ok');
console.log('network=isolated');
console.log('rootfs=read-only');
console.log('root-write=blocked');
console.log(rendered.includes('DEEPSEEK_API_KEY') ? 'secret=present' : 'secret=absent');
`,
    );
    await chmod(path.join(bin, 'docker'), 0o755);

    const cli = path.join(process.cwd(), 'src/cli/index.ts');
    const tsx = path.join(process.cwd(), 'node_modules/.bin/tsx');
    const env = { DEEPSEEK_API_KEY: 'sk-test', PATH: `${bin}:${process.env.PATH ?? ''}` };

    const initial = await execa(tsx, [cli, 'sandbox'], { cwd: workspace, env, reject: false });
    const enabled = await execa(tsx, [cli, 'sandbox', 'enable'], { cwd: workspace, env, reject: false });
    const enabledConfig = await new ConfigLoader(workspace).load();
    const status = await execa(tsx, [cli, 'sandbox', 'status'], { cwd: workspace, env, reject: false });
    const verify = await execa(tsx, [cli, 'sandbox', 'verify'], { cwd: workspace, env, reject: false });
    const disabled = await execa(tsx, [cli, 'sandbox', 'disable'], { cwd: workspace, env, reject: false });
    const disabledConfig = await new ConfigLoader(workspace).load();

    expect(initial.exitCode).toBe(0);
    expect(initial.stdout).toContain('State: disabled');

    expect(enabled.exitCode).toBe(0);
    expect(enabledConfig.sandbox.enabled).toBe(true);
    expect(enabledConfig.permissions.mode).toBe('auto-sandbox');
    expect(enabled.stdout).toContain('State: enforced');
    expect(enabled.stdout).toContain('Permission mode: auto-sandbox');

    expect(status.exitCode).toBe(0);
    expect(status.stdout).toContain('enforced via docker');

    expect(verify.exitCode).toBe(0);
    expect(verify.stdout).toContain('Sandbox verification');
    expect(verify.stdout).toContain('Container execution: ok');
    expect(verify.stdout).toContain('Workspace mount: ok');
    expect(verify.stdout).toContain('Workspace write: ok');
    expect(verify.stdout).toContain('Network isolation: ok');
    expect(verify.stdout).toContain('Root filesystem: ok');
    expect(verify.stdout).toContain('Secret isolation: ok');

    expect(disabled.exitCode).toBe(0);
    expect(disabledConfig.sandbox.enabled).toBe(false);
    expect(disabledConfig.permissions.mode).toBe('ask');
    expect(disabled.stdout).toContain('State: disabled');
  });
});
