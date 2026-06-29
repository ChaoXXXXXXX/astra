import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createId } from '../utils/ids.js';
import { nowIso } from '../utils/time.js';
import type { Workspace } from './Workspace.js';

export interface CheckpointMetadata {
  id: string;
  sessionId?: string;
  createdAt: string;
  reason: string;
  scope?: 'files' | 'workspace';
  files: Array<{ path: string; existed: boolean }>;
}

export interface CheckpointRestorePreview {
  checkpoint: CheckpointMetadata;
  restoreFiles: string[];
  removeFiles: string[];
  unchangedFiles: string[];
  missingFiles: string[];
}

export class CheckpointManager {
  readonly dir: string;

  constructor(readonly workspace: Workspace) {
    this.dir = path.join(workspace.root, '.vibe/checkpoints');
  }

  async create(files: string[], reason: string, sessionId?: string): Promise<CheckpointMetadata> {
    return this.writeCheckpoint(files, reason, sessionId, 'files');
  }

  async createWorkspace(reason: string, sessionId?: string): Promise<CheckpointMetadata> {
    const files = (await this.workspace.listFiles('**/*')).filter(isCheckpointedWorkspaceFile);
    return this.writeCheckpoint(files, reason, sessionId, 'workspace');
  }

  async list(): Promise<CheckpointMetadata[]> {
    await mkdir(this.dir, { recursive: true });
    const entries = await readdir(this.dir, { withFileTypes: true });
    const checkpoints = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => this.load(entry.name).catch(() => undefined)),
    );
    return checkpoints
      .filter((checkpoint): checkpoint is CheckpointMetadata => Boolean(checkpoint))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async load(id: string): Promise<CheckpointMetadata> {
    const raw = await readFile(path.join(this.dir, id, 'metadata.json'), 'utf8');
    return normalizeMetadata(JSON.parse(raw) as CheckpointMetadata);
  }

  async resolve(id: string): Promise<CheckpointMetadata> {
    if (id !== 'latest') return this.load(id);
    const [latest] = await this.list();
    if (!latest) throw new Error('No checkpoints available');
    return latest;
  }

  async restore(id: string): Promise<CheckpointMetadata> {
    const metadata = await this.resolve(id);
    if ((metadata.scope ?? 'files') === 'workspace') {
      const snapshotFiles = new Set(metadata.files.map((file) => file.path));
      const currentFiles = (await this.workspace.listFiles('**/*')).filter(isCheckpointedWorkspaceFile);
      await Promise.all(currentFiles.filter((file) => !snapshotFiles.has(file)).map((file) => rm(this.workspace.resolve(file), { force: true })));
    }
    await this.restoreFiles(metadata);
    return metadata;
  }

  async previewRestore(id: string): Promise<CheckpointRestorePreview> {
    const checkpoint = await this.resolve(id);
    const snapshotFiles = new Set(checkpoint.files.map((file) => file.path));
    const currentFiles = new Set((await this.workspace.listFiles('**/*')).filter(isCheckpointedWorkspaceFile));
    const restoreFiles: string[] = [];
    const unchangedFiles: string[] = [];
    const missingFiles: string[] = [];
    const removeFiles = (checkpoint.scope ?? 'files') === 'workspace'
      ? [...currentFiles].filter((file) => !snapshotFiles.has(file)).sort()
      : [];

    for (const file of checkpoint.files) {
      if (!file.existed) {
        if (currentFiles.has(file.path)) removeFiles.push(file.path);
        continue;
      }
      const snapshotContent = await readFile(path.join(this.dir, checkpoint.id, 'files', file.path)).catch(() => undefined);
      const currentContent = await readFile(this.workspace.resolve(file.path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (currentContent === undefined) missingFiles.push(file.path);
      else if (snapshotContent && Buffer.compare(snapshotContent, currentContent) === 0) unchangedFiles.push(file.path);
      else restoreFiles.push(file.path);
    }

    return {
      checkpoint,
      restoreFiles: [...new Set(restoreFiles)].sort(),
      removeFiles: [...new Set(removeFiles)].sort(),
      unchangedFiles: [...new Set(unchangedFiles)].sort(),
      missingFiles: [...new Set(missingFiles)].sort(),
    };
  }

  async rollback(id: string): Promise<CheckpointMetadata> {
    return this.restore(id);
  }

  private async writeCheckpoint(
    files: string[],
    reason: string,
    sessionId: string | undefined,
    scope: 'files' | 'workspace',
  ): Promise<CheckpointMetadata> {
    const id = createId('cp');
    const checkpointDir = path.join(this.dir, id);
    const filesDir = path.join(checkpointDir, 'files');
    await mkdir(filesDir, { recursive: true });
    const metadata: CheckpointMetadata = {
      id,
      sessionId,
      createdAt: nowIso(),
      reason,
      scope,
      files: [],
    };
    for (const file of files) {
      const source = this.workspace.resolve(file);
      const target = path.join(filesDir, file);
      const content = await readFile(source).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      metadata.files.push({ path: file, existed: content !== undefined });
      if (content !== undefined) {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content);
      }
    }
    await writeFile(path.join(checkpointDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
    return metadata;
  }

  private async restoreFiles(metadata: CheckpointMetadata): Promise<void> {
    const checkpointDir = path.join(this.dir, metadata.id);
    for (const file of metadata.files) {
      const target = this.workspace.resolve(file.path);
      if (!file.existed) {
        await rm(target, { force: true });
        continue;
      }
      await mkdir(path.dirname(target), { recursive: true });
      await cp(path.join(checkpointDir, 'files', file.path), target, { force: true });
    }
  }
}

function normalizeMetadata(metadata: CheckpointMetadata): CheckpointMetadata {
  return { ...metadata, scope: metadata.scope ?? 'files' };
}

function isCheckpointedWorkspaceFile(file: string): boolean {
  return !(
    file === '.vibe' ||
    file.startsWith('.vibe/') ||
    file === '.git' ||
    file.startsWith('.git/') ||
    file === 'node_modules' ||
    file.startsWith('node_modules/') ||
    file === 'dist' ||
    file.startsWith('dist/')
  );
}
