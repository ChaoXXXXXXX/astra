import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { describe, expect, test } from 'vitest';
import { initializeVibeProject } from '../src/cli/commands/init.js';
import { ConfigLoader } from '../src/config/ConfigLoader.js';
import { SkillLoader } from '../src/skills/SkillLoader.js';

async function tempWorkspace() {
  return mkdtemp(path.join(tmpdir(), 'vibe-init-'));
}

async function runCli(workspace: string, args: string[]) {
  return execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), ...args], {
    cwd: workspace,
    env: { DEEPSEEK_API_KEY: 'sk-test' },
    reject: false,
  });
}

describe('project initialization and config', () => {
  test('vibe init creates the complete .vibe workspace structure', async () => {
    const workspace = await tempWorkspace();

    await initializeVibeProject(workspace);

    await expect(stat(path.join(workspace, '.vibe/config.yaml'))).resolves.toBeTruthy();
    await expect(stat(path.join(workspace, '.vibe/VIBE.md'))).resolves.toBeTruthy();
    await expect(stat(path.join(workspace, '.vibe/hooks.yaml'))).resolves.toBeTruthy();
    await expect(stat(path.join(workspace, '.vibe/skills/debug/SKILL.md'))).resolves.toBeTruthy();
    await expect(stat(path.join(workspace, '.vibe/tools'))).resolves.toBeTruthy();
    await expect(stat(path.join(workspace, '.vibe/sessions'))).resolves.toBeTruthy();
    await expect(stat(path.join(workspace, '.vibe/checkpoints'))).resolves.toBeTruthy();
  });

  test('ConfigLoader reads validated defaults and updates nested values', async () => {
    const workspace = await tempWorkspace();
    await initializeVibeProject(workspace);
    const loader = new ConfigLoader(workspace);

    const config = await loader.load();
    expect(config.model.provider).toBe('openaiCompat');
    expect(config.model.name).toBe('deepseek-v4-pro');
    expect(config.model.apiKeyEnv).toBe('DEEPSEEK_API_KEY');
    expect(config.prompt).toEqual(expect.objectContaining({ profile: 'default', version: '1' }));
    expect(config.cost).toEqual(expect.objectContaining({ currency: 'USD', pricing: [] }));
    expect(config.workspace.additionalDirectories).toEqual([]);
    expect(config.permissions.autoAllowTools).toContain('read_file');

    await loader.set('model.provider', 'mock');
    await loader.set('model.name', 'mock-agent');

    const updated = await loader.load();
    expect(updated.model.provider).toBe('mock');
    expect(updated.model.name).toBe('mock-agent');

    const raw = await readFile(path.join(workspace, '.vibe/config.yaml'), 'utf8');
    expect(raw).toContain('provider: mock');
  });

  test('skills create scaffolds a normalized project skill that can be loaded', async () => {
    const workspace = await tempWorkspace();

    const created = await runCli(workspace, [
      'skills',
      'create',
      'Agent Dev',
      '--description',
      'Use when developing local coding agents.',
      '--tools',
      'grep,read_file,apply_patch,run_tests',
      '--permission',
      'ask',
    ]);
    const loaded = await new SkillLoader(workspace).loadAll();
    const raw = await readFile(path.join(workspace, '.vibe/skills/agent-dev/SKILL.md'), 'utf8');
    const duplicate = await runCli(workspace, ['skills', 'create', 'agent-dev']);

    expect(created.exitCode).toBe(0);
    expect(created.stdout).toContain('.vibe/skills/agent-dev/SKILL.md');
    expect(raw).toContain('name: agent-dev');
    expect(raw).toContain('description: Use when developing local coding agents.');
    expect(raw).toContain('  - apply_patch');
    expect(raw).toContain('permissionPreset: ask');
    expect(raw).toContain('# Agent Dev Skill');
    expect(loaded.map((skill) => skill.name)).toContain('agent-dev');
    expect(duplicate.exitCode).not.toBe(0);
    expect(duplicate.stderr).toContain('Skill already exists: agent-dev');
  });

  test('skills create accepts an unquoted multi-word skill name', async () => {
    const workspace = await tempWorkspace();

    const created = await runCli(workspace, ['skills', 'create', 'Agent', 'Dev']);
    const raw = await readFile(path.join(workspace, '.vibe/skills/agent-dev/SKILL.md'), 'utf8');

    expect(created.exitCode).toBe(0);
    expect(created.stdout).toContain('.vibe/skills/agent-dev/SKILL.md');
    expect(raw).toContain('name: agent-dev');
  });
});
