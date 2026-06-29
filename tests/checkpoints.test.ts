import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { MockAdapter } from '../src/model/MockAdapter.js';
import { CheckpointManager } from '../src/workspace/CheckpointManager.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-checkpoints-'));
  await mkdir(path.join(workspace, 'src'), { recursive: true });
  await writeFile(path.join(workspace, 'src/app.ts'), 'export const value = 1;\n');
  await writeFile(path.join(workspace, 'README.md'), '# Demo\n');
  return workspace;
}

describe('workspace checkpoints', () => {
  test('creates a workspace checkpoint and restores modified, deleted, and newly-created files', async () => {
    const root = await tempWorkspace();
    const manager = new CheckpointManager(new Workspace(root));

    const checkpoint = await manager.createWorkspace('before agent turn', 's_test');
    await writeFile(path.join(root, 'src/app.ts'), 'export const value = 2;\n');
    await writeFile(path.join(root, 'src/new.ts'), 'export const fresh = true;\n');
    await writeFile(path.join(root, 'README.md'), '# Changed\n');

    const restored = await manager.restore(checkpoint.id);

    expect(restored.id).toBe(checkpoint.id);
    expect(restored.scope).toBe('workspace');
    expect(await readFile(path.join(root, 'src/app.ts'), 'utf8')).toBe('export const value = 1;\n');
    expect(await readFile(path.join(root, 'README.md'), 'utf8')).toBe('# Demo\n');
    await expect(stat(path.join(root, 'src/new.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('lists checkpoints and does not snapshot Vibe internal state', async () => {
    const root = await tempWorkspace();
    await mkdir(path.join(root, '.vibe/sessions'), { recursive: true });
    await writeFile(path.join(root, '.vibe/sessions/internal.jsonl'), '{}\n');
    const manager = new CheckpointManager(new Workspace(root));

    const checkpoint = await manager.createWorkspace('before agent turn', 's_test');
    const listed = await manager.list();

    expect(listed.map((item) => item.id)).toContain(checkpoint.id);
    expect(checkpoint.files.map((file) => file.path)).toEqual(expect.arrayContaining(['README.md', 'src/app.ts']));
    expect(checkpoint.files.map((file) => file.path)).not.toContain('.vibe/sessions/internal.jsonl');
  });

  test('resolves latest to the newest checkpoint for one-command restore flows', async () => {
    const root = await tempWorkspace();
    const manager = new CheckpointManager(new Workspace(root));

    const first = await manager.createWorkspace('first checkpoint', 's_one');
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = await manager.createWorkspace('second checkpoint', 's_two');

    expect((await manager.resolve('latest')).id).toBe(second.id);
    expect((await manager.resolve(first.id)).id).toBe(first.id);
  });

  test('previews restore impact before mutating the workspace', async () => {
    const root = await tempWorkspace();
    const manager = new CheckpointManager(new Workspace(root));

    const checkpoint = await manager.createWorkspace('before risky edit', 's_preview');
    await writeFile(path.join(root, 'src/app.ts'), 'export const value = 2;\n');
    await writeFile(path.join(root, 'src/new.ts'), 'export const fresh = true;\n');

    const preview = await manager.previewRestore(checkpoint.id);

    expect(preview.checkpoint.id).toBe(checkpoint.id);
    expect(preview.restoreFiles).toContain('src/app.ts');
    expect(preview.removeFiles).toContain('src/new.ts');
    expect(preview.unchangedFiles).toContain('README.md');
    expect(await readFile(path.join(root, 'src/app.ts'), 'utf8')).toBe('export const value = 2;\n');
    expect(await readFile(path.join(root, 'src/new.ts'), 'utf8')).toBe('export const fresh = true;\n');
  });

  test('AgentRunner creates a restorable workspace checkpoint before act-mode tool edits', async () => {
    const root = await tempWorkspace();
    const workspace = new Workspace(root);
    const result = await new AgentRunner({
      workspace,
      model: MockAdapter.forToolLoop([
        { id: 'tool_1', name: 'write_file', input: { path: 'src/app.ts', content: 'export const value = 99;\n' } },
      ]),
    }).run({ task: 'change value', mode: 'act' });

    expect(await readFile(path.join(root, 'src/app.ts'), 'utf8')).toBe('export const value = 99;\n');
    const checkpointEvent = result.events.find((event) => event.type === 'checkpoint_created');
    expect(checkpointEvent?.checkpointId).toEqual(expect.stringMatching(/^cp_/));

    await new CheckpointManager(workspace).restore(String(checkpointEvent!.checkpointId));

    expect(await readFile(path.join(root, 'src/app.ts'), 'utf8')).toBe('export const value = 1;\n');
  });
});
