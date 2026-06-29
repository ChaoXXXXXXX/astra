import { PatchError } from '../utils/errors.js';

export type PatchChangeType = 'modify' | 'add' | 'delete' | 'rename';

export interface PatchHunk {
  header: string;
  search: string;
  replace: string;
}

export interface PatchChange {
  type: PatchChangeType;
  oldPath?: string;
  newPath?: string;
  files: string[];
  hunks: PatchHunk[];
}

export interface ParsedPatch {
  raw: string;
  files: string[];
  changes: PatchChange[];
}

export class PatchParser {
  parse(patch: string): ParsedPatch {
    if (!patch.includes('diff --git') || !patch.includes('@@')) {
      throw new PatchError('Patch must be a unified diff with git headers and hunks');
    }
    const changes = splitFileDiffs(patch).map(parseFileDiff);
    const files = new Set(changes.flatMap((change) => change.files));
    if (files.size === 0) throw new PatchError('Patch does not modify any workspace files');
    return { raw: patch.endsWith('\n') ? patch : `${patch}\n`, files: [...files], changes };
  }
}

function splitFileDiffs(patch: string): string[][] {
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      if (current.length > 0) blocks.push(current);
      current = [line];
    } else if (current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current);
  if (blocks.length === 0) throw new PatchError('Patch does not contain any diff --git blocks');
  return blocks;
}

function parseFileDiff(lines: string[]): PatchChange {
  const header = /^diff --git a\/(.+) b\/(.+)$/.exec(lines[0]);
  if (!header) throw new PatchError(`Invalid diff header: ${lines[0]}`);
  let oldPath: string | undefined = header[1];
  let newPath: string | undefined = header[2];
  const renameFrom = lines.find((line) => line.startsWith('rename from '))?.slice('rename from '.length);
  const renameTo = lines.find((line) => line.startsWith('rename to '))?.slice('rename to '.length);
  if (renameFrom) oldPath = renameFrom;
  if (renameTo) newPath = renameTo;
  const oldMarker = lines.find((line) => line.startsWith('--- '));
  const newMarker = lines.find((line) => line.startsWith('+++ '));
  if (oldMarker === '--- /dev/null') oldPath = undefined;
  if (newMarker === '+++ /dev/null') newPath = undefined;
  const type = classifyChange(lines, oldPath, newPath, Boolean(renameFrom || renameTo));
  const files = [oldPath, newPath].filter((file): file is string => Boolean(file));
  return { type, oldPath, newPath, files, hunks: parseHunks(lines) };
}

function classifyChange(
  lines: string[],
  oldPath: string | undefined,
  newPath: string | undefined,
  renamed: boolean,
): PatchChangeType {
  if (renamed || oldPath !== newPath) {
    if (oldPath && newPath && renamed) return 'rename';
  }
  if (!oldPath || lines.some((line) => line.startsWith('new file mode '))) return 'add';
  if (!newPath || lines.some((line) => line.startsWith('deleted file mode '))) return 'delete';
  if (oldPath !== newPath) return 'rename';
  return 'modify';
}

function parseHunks(lines: string[]): PatchHunk[] {
  const hunks: PatchHunk[] = [];
  let current: { header: string; oldLines: string[]; newLines: string[] } | undefined;
  const pushCurrent = () => {
    if (!current) return;
    hunks.push({
      header: current.header,
      search: current.oldLines.join(''),
      replace: current.newLines.join(''),
    });
  };
  for (const line of lines) {
    if (line.startsWith('@@')) {
      pushCurrent();
      current = { header: line, oldLines: [], newLines: [] };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('\\ No newline')) continue;
    const text = `${line.slice(1)}\n`;
    if (line.startsWith(' ')) {
      current.oldLines.push(text);
      current.newLines.push(text);
    } else if (line.startsWith('-')) {
      current.oldLines.push(text);
    } else if (line.startsWith('+')) {
      current.newLines.push(text);
    }
  }
  pushCurrent();
  return hunks;
}
