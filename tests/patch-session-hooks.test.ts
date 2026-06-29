import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { HookRunner } from '../src/hooks/HookRunner.js';
import { PermissionGuard } from '../src/permission/PermissionGuard.js';
import { PatchApplier } from '../src/patch/PatchApplier.js';
import { SessionStore } from '../src/session/SessionStore.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-patch-'));
  await writeFile(path.join(workspace, 'hello.txt'), 'hello\n');
  return workspace;
}

describe('patches, checkpoints, sessions, and hooks', () => {
  test('PatchApplier validates, checkpoints, applies, and rolls back unified diffs', async () => {
    const workspaceRoot = await tempWorkspace();
    const workspace = new Workspace(workspaceRoot);
    const applier = new PatchApplier(workspace, new PermissionGuard({ mode: 'accept-edits' }));
    const patch = [
      'diff --git a/hello.txt b/hello.txt',
      '--- a/hello.txt',
      '+++ b/hello.txt',
      '@@ -1 +1 @@',
      '-hello',
      '+hello world',
      '',
    ].join('\n');

    const result = await applier.apply({ patch, reason: 'make greeting explicit' });

    expect(result.content).toContain('Patch applied');
    expect(await readFile(path.join(workspaceRoot, 'hello.txt'), 'utf8')).toBe('hello world\n');

    await applier.rollback(result.data!.checkpointId);
    expect(await readFile(path.join(workspaceRoot, 'hello.txt'), 'utf8')).toBe('hello\n');
  });

  test('SessionStore persists timeline events and supports resume/fork/export', async () => {
    const workspaceRoot = await tempWorkspace();
    const store = new SessionStore(workspaceRoot);

    const session = await store.create({ task: 'fix login', mode: 'act', model: 'mock' });
    await store.append(session.id, { type: 'user', content: 'fix login' });
    await store.append(session.id, { type: 'tool_call', name: 'grep', input: { pattern: 'login' } });
    await store.append(session.id, { type: 'final', summary: 'verified' });

    const resumed = await store.load(session.id);
    expect(resumed.events.map((event) => event.type)).toEqual([
      'session_start',
      'user',
      'tool_call',
      'final',
    ]);

    const forked = await store.fork(session.id, 'try session auth');
    expect(forked.id).not.toBe(session.id);
    expect(forked.task).toBe('try session auth');

    const markdown = await store.exportMarkdown(session.id);
    expect(markdown).toContain('# Vibe Session');
    expect(markdown).toContain('fix login');
  });

  test('SessionStore manages local session history for cleanup commands', async () => {
    const workspaceRoot = await tempWorkspace();
    const store = new SessionStore(workspaceRoot);

    const completed = await store.create({ task: 'completed auth work', mode: 'act', model: 'mock' });
    await store.append(completed.id, { type: 'user', content: 'completed auth work' });
    await store.append(completed.id, { type: 'final', summary: 'done' });
    const open = await store.create({ task: 'open auth work', mode: 'act', model: 'mock' });
    await store.append(open.id, { type: 'user', content: 'open auth work' });
    const old = await store.create({ task: 'old work', mode: 'plan', model: 'mock' });
    const latest = await store.create({ task: 'latest work', mode: 'plan', model: 'mock' });

    await writeFile(path.join(workspaceRoot, '.vibe/sessions', `${old.id}.meta.json`), JSON.stringify({ ...old, updatedAt: '2026-01-01T00:00:00.000Z', events: [] }));
    await writeFile(path.join(workspaceRoot, '.vibe/sessions', `${latest.id}.meta.json`), JSON.stringify({ ...latest, updatedAt: '2026-01-03T00:00:00.000Z', events: [] }));
    await writeFile(path.join(workspaceRoot, '.vibe/sessions', `${open.id}.meta.json`), JSON.stringify({ ...open, updatedAt: '2026-01-02T00:00:00.000Z', events: [] }));

    const renamed = await store.rename(open.id, 'Auth follow-up');
    expect(renamed.name).toBe('Auth follow-up');
    expect((await store.load(open.id)).name).toBe('Auth follow-up');

    const cleaned = await store.cleanCompleted();
    expect(cleaned.map((session) => session.id)).toEqual([completed.id]);
    await expect(store.load(completed.id)).rejects.toThrow(`Session not found: ${completed.id}`);
    expect(await store.load(open.id)).toMatchObject({ id: open.id, name: 'Auth follow-up' });

    const pruned = await store.keepRecent(1);
    expect(pruned.map((session) => session.id).sort()).toEqual([old.id, open.id].sort());
    expect((await store.list()).map((session) => session.id)).toEqual([latest.id]);

    const removed = await store.remove(latest.id);
    expect(removed.id).toBe(latest.id);
    await expect(store.load(latest.id)).rejects.toThrow(`Session not found: ${latest.id}`);
  });

  test('HookRunner allows hooks to deny tool use deterministically', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeFile(
      path.join(workspaceRoot, '.vibe-hooks.json'),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'run_command',
              type: 'inline',
              decision: 'deny',
              message: 'commands disabled in this workspace',
            },
          ],
        },
      }),
    );
    const runner = new HookRunner(workspaceRoot, '.vibe-hooks.json');

    const result = await runner.run('PreToolUse', {
      sessionId: 's_test',
      tool: 'run_command',
      toolInput: { command: 'npm test' },
      cwd: workspaceRoot,
    });

    expect(result.decision).toBe('deny');
    expect(result.message).toContain('commands disabled');
  });
});
