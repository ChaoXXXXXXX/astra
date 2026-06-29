import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { PatchApplier } from '../src/patch/PatchApplier.js';
import { PatchParser } from '../src/patch/PatchParser.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-patch-engine-'));
  await mkdir(path.join(workspace, 'src'), { recursive: true });
  await writeFile(path.join(workspace, 'src/hello.txt'), 'hello\n');
  await writeFile(path.join(workspace, 'src/remove.txt'), 'remove me\n');
  await writeFile(path.join(workspace, 'src/old-name.txt'), 'old name\n');
  return workspace;
}

function applier(workspaceRoot: string) {
  return new PatchApplier(new Workspace(workspaceRoot), new PermissionGuard({ mode: 'accept-edits' }));
}

describe('patch engine stage 3 behavior', () => {
  test('PatchParser classifies add, delete, rename, and modify operations', () => {
    const patch = [
      'diff --git a/src/hello.txt b/src/hello.txt',
      '--- a/src/hello.txt',
      '+++ b/src/hello.txt',
      '@@ -1 +1 @@',
      '-hello',
      '+hello world',
      'diff --git a/src/new.txt b/src/new.txt',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/new.txt',
      '@@ -0,0 +1 @@',
      '+new file',
      'diff --git a/src/remove.txt b/src/remove.txt',
      'deleted file mode 100644',
      '--- a/src/remove.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-remove me',
      'diff --git a/src/old-name.txt b/src/new-name.txt',
      'similarity index 80%',
      'rename from src/old-name.txt',
      'rename to src/new-name.txt',
      '--- a/src/old-name.txt',
      '+++ b/src/new-name.txt',
      '@@ -1 +1 @@',
      '-old name',
      '+new name',
      '',
    ].join('\n');

    const parsed = new PatchParser().parse(patch);

    expect(parsed.files).toEqual(
      expect.arrayContaining(['src/hello.txt', 'src/new.txt', 'src/remove.txt', 'src/old-name.txt', 'src/new-name.txt']),
    );
    expect(parsed.changes.map((change) => change.type)).toEqual(['modify', 'add', 'delete', 'rename']);
    expect(parsed.changes[3]).toMatchObject({
      oldPath: 'src/old-name.txt',
      newPath: 'src/new-name.txt',
      type: 'rename',
    });
  });

  test('PatchApplier applies new file, delete file, rename file, and rollback restores all paths', async () => {
    const workspaceRoot = await tempWorkspace();
    const patch = [
      'diff --git a/src/new.txt b/src/new.txt',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/new.txt',
      '@@ -0,0 +1 @@',
      '+new file',
      'diff --git a/src/remove.txt b/src/remove.txt',
      'deleted file mode 100644',
      '--- a/src/remove.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-remove me',
      'diff --git a/src/old-name.txt b/src/new-name.txt',
      'similarity index 80%',
      'rename from src/old-name.txt',
      'rename to src/new-name.txt',
      '--- a/src/old-name.txt',
      '+++ b/src/new-name.txt',
      '@@ -1 +1 @@',
      '-old name',
      '+new name',
      '',
    ].join('\n');

    const result = await applier(workspaceRoot).apply({ patch, reason: 'exercise file operations' });

    expect(result.content).toContain('Patch applied');
    expect(result.data!.changes.map((change) => change.type)).toEqual(['add', 'delete', 'rename']);
    await expect(readFile(path.join(workspaceRoot, 'src/new.txt'), 'utf8')).resolves.toBe('new file\n');
    await expect(stat(path.join(workspaceRoot, 'src/remove.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(path.join(workspaceRoot, 'src/old-name.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(path.join(workspaceRoot, 'src/new-name.txt'), 'utf8')).resolves.toBe('new name\n');

    await applier(workspaceRoot).rollback(result.data!.checkpointId);

    await expect(stat(path.join(workspaceRoot, 'src/new.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(path.join(workspaceRoot, 'src/remove.txt'), 'utf8')).resolves.toBe('remove me\n');
    await expect(readFile(path.join(workspaceRoot, 'src/old-name.txt'), 'utf8')).resolves.toBe('old name\n');
    await expect(stat(path.join(workspaceRoot, 'src/new-name.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('PatchApplier reports actionable diagnostics when patch cannot be applied', async () => {
    const workspaceRoot = await tempWorkspace();
    const patch = [
      'diff --git a/src/hello.txt b/src/hello.txt',
      '--- a/src/hello.txt',
      '+++ b/src/hello.txt',
      '@@ -1 +1 @@',
      '-missing line',
      '+replacement',
      '',
    ].join('\n');

    await expect(applier(workspaceRoot).apply({ patch, reason: 'bad context' })).rejects.toThrow(
      /Patch apply failed for src\/hello\.txt/,
    );
  });

  test('PatchApplier uses exact search-replace fallback when git context line numbers drift', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeFile(path.join(workspaceRoot, 'src/hello.txt'), 'intro\nhello\noutro\n');
    const patch = [
      'diff --git a/src/hello.txt b/src/hello.txt',
      '--- a/src/hello.txt',
      '+++ b/src/hello.txt',
      '@@ -1 +1 @@',
      '-hello',
      '+hello world',
      '',
    ].join('\n');

    const result = await applier(workspaceRoot).apply({ patch, reason: 'line number drift' });

    expect(result.content).toContain('search-replace fallback');
    expect(await readFile(path.join(workspaceRoot, 'src/hello.txt'), 'utf8')).toBe('intro\nhello world\noutro\n');
  });
});
