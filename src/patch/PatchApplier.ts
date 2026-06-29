import { execa } from 'execa';
import { readFile, writeFile } from 'node:fs/promises';
import { PermissionGuard } from '../permission/PermissionGuard.js';
import { PatchError } from '../utils/errors.js';
import type { ToolResult } from '../tools/Tool.js';
import { CheckpointManager } from '../workspace/CheckpointManager.js';
import type { Workspace } from '../workspace/Workspace.js';
import { DiffRenderer } from './DiffRenderer.js';
import type { ParsedPatch, PatchChange } from './PatchParser.js';
import { PatchParser } from './PatchParser.js';
import { PatchValidator } from './PatchValidator.js';

export interface ApplyPatchInput {
  patch: string;
  reason?: string;
}

export interface ApplyPatchData {
  files: string[];
  checkpointId: string;
  changes: PatchChange[];
  appliedWith: 'git-apply' | 'search-replace-fallback';
}

export class PatchApplier {
  constructor(
    readonly workspace: Workspace,
    readonly permissionGuard = new PermissionGuard({ mode: 'accept-edits' }),
  ) {}

  async apply(input: ApplyPatchInput): Promise<ToolResult<ApplyPatchData>> {
    const parsed = new PatchParser().parse(input.patch);
    await new PatchValidator(this.workspace).validate(parsed);
    const decision = this.permissionGuard.checkTool({ name: 'apply_patch', permission: 'ask', readOnly: false });
    if (decision.decision === 'deny') throw new PatchError(decision.reason);
    if (decision.decision === 'ask') throw new PatchError('Patch requires approval in this execution context');
    const checkpoint = await new CheckpointManager(this.workspace).create(
      parsed.files,
      input.reason ?? 'before apply_patch',
    );

    const appliedWith = await this.applyWithGitOrFallback(parsed);
    await execa('git', ['diff', '--check'], { cwd: this.workspace.root, reject: false }).catch(() => undefined);

    return {
      content: [
        `Patch applied to ${parsed.files.join(', ')}`,
        appliedWith === 'search-replace-fallback' ? 'Applied using search-replace fallback.' : undefined,
        '',
        new DiffRenderer().render(parsed.raw),
      ]
        .filter((line) => line !== undefined)
        .join('\n'),
      data: { files: parsed.files, checkpointId: checkpoint.id, changes: parsed.changes, appliedWith },
    };
  }

  async rollback(checkpointId: string): Promise<ToolResult> {
    const metadata = await new CheckpointManager(this.workspace).rollback(checkpointId);
    return { content: `Rolled back checkpoint ${metadata.id}`, data: metadata };
  }

  private async gitApply(patch: string, args: string[]): Promise<void> {
    const result = await execa('git', ['apply', ...args], {
      cwd: this.workspace.root,
      input: patch,
      reject: false,
    });
    if (result.exitCode !== 0) {
      throw new PatchError(`git apply ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
    }
  }

  private async applyWithGitOrFallback(parsed: ParsedPatch): Promise<ApplyPatchData['appliedWith']> {
    try {
      await this.gitApply(parsed.raw, ['--check']);
      await this.gitApply(parsed.raw, []);
      return 'git-apply';
    } catch (error) {
      const fallback = await this.applySearchReplaceFallback(parsed);
      if (fallback.applied) return 'search-replace-fallback';
      throw new PatchError(
        [
          `Patch apply failed for ${parsed.files.join(', ')}`,
          error instanceof Error ? error.message : String(error),
          fallback.reason ? `Fallback failed: ${fallback.reason}` : undefined,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }
  }

  private async applySearchReplaceFallback(
    parsed: ParsedPatch,
  ): Promise<{ applied: true } | { applied: false; reason: string }> {
    if (parsed.changes.some((change) => change.type !== 'modify')) {
      return { applied: false, reason: 'fallback only supports modify hunks' };
    }
    const updates: Array<{ file: string; content: string }> = [];
    for (const change of parsed.changes) {
      const file = change.newPath ?? change.oldPath;
      if (!file) return { applied: false, reason: 'change has no file path' };
      let content = await readFile(this.workspace.resolve(file), 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (content === undefined) return { applied: false, reason: `${file} does not exist` };
      for (const hunk of change.hunks) {
        if (!hunk.search) return { applied: false, reason: `${file} hunk has no search content` };
        const count = countOccurrences(content, hunk.search);
        if (count !== 1) {
          return { applied: false, reason: `${file} hunk matched ${count} times` };
        }
        content = content.replace(hunk.search, hunk.replace);
      }
      updates.push({ file, content });
    }
    for (const update of updates) {
      await writeFile(this.workspace.resolve(update.file), update.content, 'utf8');
    }
    return { applied: true };
  }
}

function countOccurrences(content: string, search: string): number {
  let count = 0;
  let index = content.indexOf(search);
  while (index !== -1) {
    count += 1;
    index = content.indexOf(search, index + search.length);
  }
  return count;
}
