import { lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { PermissionError } from '../utils/errors.js';
import { normalizeRelative } from '../utils/fs.js';

export class PathGuard {
  constructor(
    readonly workspaceRoot: string,
    readonly denyFiles: string[] = ['.env', '.env.*', '**/secrets/**', '.git/**'],
    readonly allowSymlinks = false,
  ) {}

  async assertReadable(inputPath: string): Promise<string> {
    const resolved = this.resolveInsideWorkspace(inputPath);
    await this.assertDeniedPattern(resolved);
    const fileStat = await stat(resolved).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new PermissionError(`Path does not exist: ${inputPath}`);
      throw error;
    });
    if (fileStat.isDirectory()) {
      throw new PermissionError(`Refusing to read directory as file: ${inputPath}`);
    }
    await this.assertSymlinkSafe(resolved);
    return resolved;
  }

  async assertWritable(inputPath: string): Promise<string> {
    const resolved = this.resolveInsideWorkspace(inputPath);
    await this.assertDeniedPattern(resolved);
    await this.assertSymlinkSafe(resolved, true);
    return resolved;
  }

  resolveInsideWorkspace(inputPath: string): string {
    if (!inputPath || inputPath.includes('\0')) {
      throw new PermissionError('Invalid path');
    }
    const root = path.resolve(this.workspaceRoot);
    const resolved = path.resolve(root, inputPath);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new PermissionError(`Path escapes workspace: ${inputPath}`);
    }
    return resolved;
  }

  private async assertDeniedPattern(resolved: string): Promise<void> {
    const rel = normalizeRelative(path.relative(path.resolve(this.workspaceRoot), resolved));
    if (this.denyFiles.some((pattern) => globLikeMatch(pattern, rel))) {
      throw new PermissionError(`File is protected by denyFiles: ${rel}`);
    }
  }

  private async assertSymlinkSafe(resolved: string, allowMissing = false): Promise<void> {
    const entry = await lstat(resolved).catch((error: NodeJS.ErrnoException) => {
      if (allowMissing && error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!entry) return;
    if (entry.isSymbolicLink() && !this.allowSymlinks) {
      throw new PermissionError(`Symlinks are disabled: ${path.relative(this.workspaceRoot, resolved)}`);
    }
    const realRoot = await realpath(this.workspaceRoot);
    const realTarget = await realpath(resolved);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new PermissionError(`Path escapes workspace via symlink: ${resolved}`);
    }
  }
}

export function globLikeMatch(pattern: string, candidate: string): boolean {
  const normalizedPattern = normalizeRelative(pattern);
  if (normalizedPattern === candidate) return true;
  const escaped = normalizedPattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('**', '\u0000')
    .replaceAll('*', '[^/]*')
    .replaceAll('\u0000', '.*');
  return new RegExp(`^${escaped}$`).test(candidate);
}
