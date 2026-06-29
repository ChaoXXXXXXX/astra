import type { CheckpointMetadata, CheckpointRestorePreview } from './CheckpointManager.js';

export function formatCheckpointList(checkpoints: CheckpointMetadata[]): string {
  if (checkpoints.length === 0) return 'Checkpoints: none';
  return [
    'Checkpoints',
    'ID\tScope\tCreated\tSession\tFiles\tReason',
    ...checkpoints.map((checkpoint) =>
      [
        checkpoint.id,
        checkpoint.scope ?? 'files',
        checkpoint.createdAt,
        checkpoint.sessionId ?? '-',
        String(checkpoint.files.length),
        oneLine(checkpoint.reason, 100),
      ].join('\t'),
    ),
  ].join('\n');
}

export function formatCheckpointDetail(checkpoint: CheckpointMetadata): string {
  return [
    `Checkpoint ${checkpoint.id}`,
    `Scope: ${checkpoint.scope ?? 'files'}`,
    `Created: ${checkpoint.createdAt}`,
    `Session: ${checkpoint.sessionId ?? '-'}`,
    `Reason: ${checkpoint.reason}`,
    `Files: ${checkpoint.files.length}`,
    ...checkpoint.files.slice(0, 200).map((file) => `${file.existed ? 'restore' : 'remove'}\t${file.path}`),
    ...(checkpoint.files.length > 200 ? [`... ${checkpoint.files.length - 200} more files`] : []),
  ].join('\n');
}

export function formatCheckpointRestorePreview(preview: CheckpointRestorePreview): string {
  return [
    `Checkpoint Restore Preview ${preview.checkpoint.id}`,
    `Reason: ${preview.checkpoint.reason}`,
    `Restore files: ${preview.restoreFiles.length}`,
    `Remove files: ${preview.removeFiles.length}`,
    `Missing files: ${preview.missingFiles.length}`,
    `Unchanged files: ${preview.unchangedFiles.length}`,
    ...section('Files to restore', 'restore', preview.restoreFiles),
    ...section('Files to remove', 'remove', preview.removeFiles),
    ...section('Missing files to recreate', 'restore-missing', preview.missingFiles),
    ...section('Unchanged files', 'unchanged', preview.unchangedFiles.slice(0, 80)),
    ...(preview.unchangedFiles.length > 80 ? [`... ${preview.unchangedFiles.length - 80} more unchanged files`] : []),
    'Run /undo, /checkpoints restore latest, or checkpoints restore latest to apply this restore.',
  ].join('\n');
}

function oneLine(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}

function section(title: string, label: string, files: string[]): string[] {
  if (files.length === 0) return [];
  return [title, ...files.map((file) => `${label}\t${file}`)];
}
