import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import { PathGuard } from '../permission/PathGuard.js';
import { normalizeRelative } from '../utils/fs.js';
import { IgnoreManager } from './IgnoreManager.js';

const defaultListIgnore = [
  'node_modules/**',
  '.git/**',
  '.Trash/**',
  '.Trashes/**',
  '.Spotlight-V100/**',
  '.DocumentRevisions-V100/**',
  '.TemporaryItems/**',
  '.fseventsd/**',
];

interface WorkspaceMount {
  root: string;
  pathGuard: PathGuard;
  prefix?: string;
}

export class Workspace {
  readonly root: string;
  readonly pathGuard: PathGuard;
  readonly additionalDirectories: string[];
  private readonly mounts: WorkspaceMount[];

  constructor(root: string, denyFiles?: string[], additionalDirectories: string[] = []) {
    this.root = path.resolve(root);
    this.pathGuard = new PathGuard(this.root, denyFiles);
    this.additionalDirectories = uniqueResolvedDirectories(additionalDirectories, this.root);
    this.mounts = [
      { root: this.root, pathGuard: this.pathGuard },
      ...buildAdditionalMounts(this.additionalDirectories, denyFiles),
    ];
  }

  async readText(relativePath: string): Promise<string> {
    const routed = this.routePath(relativePath);
    const resolved = await routed.mount.pathGuard.assertReadable(routed.localPath);
    return readFile(resolved, 'utf8');
  }

  async writeText(relativePath: string, content: string): Promise<void> {
    const routed = this.routePath(relativePath);
    const resolved = await routed.mount.pathGuard.assertWritable(routed.localPath);
    await writeFile(resolved, content, 'utf8');
  }

  async listFiles(pattern = '**/*'): Promise<string[]> {
    const files = await Promise.all(
      this.mounts.flatMap((mount) => {
        const routedPattern = this.routePattern(pattern, mount);
        if (!routedPattern) return [];
        return [this.listMountFiles(mount, routedPattern)];
      }),
    );
    return files.flat().sort();
  }

  async listFileMentions(pattern = '**/*'): Promise<string[]> {
    const mentions = new Set<string>();
    for (const mount of this.mounts) {
      const routedPattern = this.routePattern(pattern, mount);
      if (!routedPattern) continue;
      if (mount.prefix) mentions.add(`${mount.prefix}/`);
      const [directories, files] = await Promise.all([
        this.listMountPaths(mount, routedPattern, { onlyDirectories: true }),
        this.listMountPaths(mount, routedPattern, { onlyFiles: true }),
      ]);
      for (const directory of directories) mentions.add(this.formatMountPath(mount, `${directory}/`));
      for (const file of files) mentions.add(this.formatMountPath(mount, file));
    }
    return [...mentions].sort();
  }

  listDirectoryMounts(): Array<{ root: string; prefix?: string; primary: boolean }> {
    return this.mounts.map((mount, index) => ({
      root: mount.root,
      ...(mount.prefix ? { prefix: mount.prefix } : {}),
      primary: index === 0,
    }));
  }

  async assertWritablePath(relativePath: string): Promise<string> {
    const routed = this.routePath(relativePath);
    return routed.mount.pathGuard.assertWritable(routed.localPath);
  }

  resolve(relativePath: string): string {
    const routed = this.routePath(relativePath);
    return routed.mount.pathGuard.resolveInsideWorkspace(routed.localPath);
  }

  relative(absolutePath: string): string {
    const resolved = path.resolve(absolutePath);
    for (const mount of this.mounts) {
      if (resolved === mount.root || resolved.startsWith(mount.root + path.sep)) {
        const relativePath = normalizeRelative(path.relative(mount.root, resolved));
        return this.formatMountPath(mount, relativePath);
      }
    }
    return normalizeRelative(path.relative(this.root, absolutePath));
  }

  async fileSize(relativePath: string): Promise<number> {
    return (await stat(this.resolve(relativePath))).size;
  }

  private async listMountFiles(mount: WorkspaceMount, pattern: string): Promise<string[]> {
    const files = await this.listMountPaths(mount, pattern, { onlyFiles: true });
    return files.map((file) => this.formatMountPath(mount, file));
  }

  private async listMountPaths(
    mount: WorkspaceMount,
    pattern: string,
    options: { onlyFiles?: boolean; onlyDirectories?: boolean },
  ): Promise<string[]> {
    const allow = await new IgnoreManager(mount.root).load();
    const files = await fg(pattern, {
      cwd: mount.root,
      dot: true,
      onlyFiles: options.onlyFiles ?? false,
      onlyDirectories: options.onlyDirectories ?? false,
      unique: true,
      followSymbolicLinks: false,
      suppressErrors: true,
      ignore: defaultListIgnore,
    });
    return files.map(normalizeRelative).filter(allow).sort();
  }

  private routePath(relativePath: string): { mount: WorkspaceMount; localPath: string } {
    const normalized = normalizeInputPath(relativePath);
    const [head, ...tail] = normalized.split('/');
    const additionalMount = this.mounts.find((mount) => mount.prefix === head);
    if (!additionalMount) return { mount: this.mounts[0]!, localPath: relativePath };
    return { mount: additionalMount, localPath: tail.join('/') || '.' };
  }

  private routePattern(pattern: string, mount: WorkspaceMount): string | undefined {
    const normalized = normalizeInputPath(pattern || '**/*');
    if (!mount.prefix) {
      const targetsAdditionalMount = this.mounts.some((candidate) => candidate.prefix && patternTargetsPrefix(normalized, candidate.prefix));
      return targetsAdditionalMount ? undefined : normalized;
    }
    if (isAllFilesPattern(normalized)) return normalized;
    if (normalized === mount.prefix || normalized === `${mount.prefix}/`) return '**/*';
    if (normalized.startsWith(`${mount.prefix}/`)) return normalized.slice(mount.prefix.length + 1) || '**/*';
    return this.mounts.some((candidate) => candidate.prefix && patternTargetsPrefix(normalized, candidate.prefix)) ? undefined : normalized;
  }

  private formatMountPath(mount: WorkspaceMount, relativePath: string): string {
    const normalized = normalizeRelative(relativePath).replace(/^\.\//, '');
    if (!mount.prefix) return normalized;
    if (!normalized || normalized === '.') return `${mount.prefix}/`;
    return `${mount.prefix}/${normalized}`;
  }
}

function uniqueResolvedDirectories(directories: string[], primaryRoot: string): string[] {
  const seen = new Set([path.resolve(primaryRoot)]);
  const resolved: string[] = [];
  for (const directory of directories) {
    const absolute = path.resolve(directory);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    resolved.push(absolute);
  }
  return resolved;
}

function buildAdditionalMounts(directories: string[], denyFiles?: string[]): WorkspaceMount[] {
  const usedPrefixes = new Set<string>();
  return directories.map((directory) => {
    const prefix = uniquePrefix(path.basename(directory) || 'root', usedPrefixes);
    return {
      root: directory,
      prefix,
      pathGuard: new PathGuard(directory, denyFiles),
    };
  });
}

function uniquePrefix(base: string, usedPrefixes: Set<string>): string {
  const safeBase = normalizeRelative(base).replace(/[/\0]/g, '-') || 'root';
  let candidate = safeBase;
  let suffix = 2;
  while (usedPrefixes.has(candidate)) {
    candidate = `${safeBase}-${suffix}`;
    suffix += 1;
  }
  usedPrefixes.add(candidate);
  return candidate;
}

function normalizeInputPath(input: string): string {
  return normalizeRelative(input).replace(/^\.\//, '');
}

function isAllFilesPattern(pattern: string): boolean {
  return pattern === '**/*' || pattern === '**' || pattern === '*';
}

function patternTargetsPrefix(pattern: string, prefix: string): boolean {
  return pattern === prefix || pattern === `${prefix}/` || pattern.startsWith(`${prefix}/`);
}
