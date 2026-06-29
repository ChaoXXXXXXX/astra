import type { ApprovalDecision, ApprovalRequest } from '../../ui/approvalPrompt.js';

export function approvalDecisionFromKey(input: string): ApprovalDecision | undefined {
  const normalized = input.trim().toLowerCase();
  if (normalized === 'y') return { type: 'allow_once' };
  if (normalized === 'a') return { type: 'allow_always' };
  if (normalized === 'n') return { type: 'deny' };
  if (normalized === 'd') return { type: 'show_diff' };
  return undefined;
}

export function renderApprovalLines(request: ApprovalRequest, showDiff = false): string[] {
  return [
    'Tool approval',
    `Tool: ${request.tool}`,
    request.reason ? `Reason: ${request.reason}` : undefined,
    request.affectedFiles?.length ? `Files: ${request.affectedFiles.join(', ')}` : undefined,
    request.risk?.length ? `Risk: ${request.risk.join('; ')}` : undefined,
    '',
    '[y] allow once  [a] always allow  [n] deny  [d] diff',
    showDiff ? '' : undefined,
    showDiff ? request.diff || 'No diff available for this tool call.' : undefined,
  ].filter((line) => line !== undefined);
}
