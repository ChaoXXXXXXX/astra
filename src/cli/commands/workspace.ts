import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigLoader } from '../../config/ConfigLoader.js';
import { VibeError } from '../../utils/errors.js';
import { Workspace } from '../../workspace/Workspace.js';

export interface AddWorkspaceDirectoryResult {
  path: string;
  prefix: string;
  alreadyPresent: boolean;
}

export async function addWorkspaceDirectory(workspaceRoot: string, directory: string): Promise<AddWorkspaceDirectoryResult> {
  const requested = directory.trim();
  if (!requested) throw new VibeError('Usage: /add-dir <path>');
  const absolute = resolveWorkspaceDirectory(workspaceRoot, requested);
  const entry = await stat(absolute).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new VibeError(`Directory does not exist: ${requested}`);
    throw error;
  });
  if (!entry.isDirectory()) throw new VibeError(`Not a directory: ${requested}`);

  const loader = new ConfigLoader(workspaceRoot);
  const config = await loader.load();
  const existing = config.workspace.additionalDirectories.map((item) => path.resolve(item));
  const alreadyPresent = existing.includes(absolute) || absolute === path.resolve(workspaceRoot);
  const nextDirectories = alreadyPresent ? config.workspace.additionalDirectories : [...config.workspace.additionalDirectories, absolute];
  if (!alreadyPresent) {
    await loader.write({
      ...config,
      workspace: {
        ...config.workspace,
        additionalDirectories: nextDirectories,
      },
    });
  }
  const workspace = new Workspace(workspaceRoot, config.workspace.denyFiles, nextDirectories);
  const mount = workspace.listDirectoryMounts().find((candidate) => candidate.root === absolute);
  return {
    path: absolute,
    prefix: mount?.prefix ?? path.basename(absolute),
    alreadyPresent,
  };
}

export async function formatWorkspaceDirectories(workspaceRoot: string): Promise<string> {
  const config = await new ConfigLoader(workspaceRoot).load();
  const workspace = new Workspace(workspaceRoot, config.workspace.denyFiles, config.workspace.additionalDirectories);
  const mounts = workspace.listDirectoryMounts();
  const rows = mounts.map((mount) => {
    if (mount.primary) return `root\t${mount.root}`;
    return `extra\t@${mount.prefix}/\t${mount.root}`;
  });
  return ['Workspace directories:', ...rows].join('\n');
}

export function formatAddWorkspaceDirectoryResult(result: AddWorkspaceDirectoryResult): string {
  const verb = result.alreadyPresent ? 'Already added' : 'Added';
  return `${verb} @${result.prefix}/ -> ${result.path}`;
}

function resolveWorkspaceDirectory(workspaceRoot: string, directory: string): string {
  const expanded = directory === '~' || directory.startsWith('~/') ? path.join(os.homedir(), directory.slice(2)) : directory;
  return path.resolve(workspaceRoot, expanded);
}
