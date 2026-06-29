import { createInterface } from 'node:readline/promises';
import type { Writable } from 'node:stream';

export type ApprovalDecision =
  | { type: 'allow_once' }
  | { type: 'allow_always' }
  | { type: 'deny' }
  | { type: 'show_diff' };

export interface ApprovalRequest {
  tool: string;
  reason?: string;
  risk?: string[];
  affectedFiles?: string[];
  diff?: string;
}

export type ApprovalPrompt = (request: ApprovalRequest) => Promise<Exclude<ApprovalDecision, { type: 'show_diff' }>>;

export function parseApprovalInput(input: string): ApprovalDecision {
  const normalized = input.trim().toLowerCase();
  if (normalized === 'y') return { type: 'allow_once' };
  if (normalized === 'a') return { type: 'allow_always' };
  if (normalized === 'd') return { type: 'show_diff' };
  return { type: 'deny' };
}

export function createApprovalPrompt(options: {
  ask: (message: string) => Promise<string>;
  write: (message: string) => void;
}): ApprovalPrompt {
  return async (request) => {
    for (;;) {
      options.write(renderApprovalRequest(request));
      const decision = parseApprovalInput(await options.ask('[y] allow once  [a] always allow  [n] deny  [d] diff > '));
      if (decision.type === 'show_diff') {
        options.write(request.diff || 'No diff available for this tool call.');
        continue;
      }
      return decision;
    }
  };
}

export function createReadlineApprovalPrompt(input = process.stdin, output: Writable = process.stdout): ApprovalPrompt {
  return async (request) => {
    const rl = createInterface({ input, output });
    const prompt = createApprovalPrompt({
      ask: (message) => rl.question(message),
      write: (message) => output.write(`${message}\n`),
    });
    try {
      return await prompt(request);
    } finally {
      rl.close();
    }
  };
}

export async function approveOnce(message: string): Promise<boolean> {
  const decision = await createReadlineApprovalPrompt()({ tool: message });
  return decision.type === 'allow_once' || decision.type === 'allow_always';
}

function renderApprovalRequest(request: ApprovalRequest): string {
  return [
    `Agent requests tool: ${request.tool}`,
    request.reason ? `Reason: ${request.reason}` : undefined,
    request.affectedFiles?.length ? ['Affected files:', ...request.affectedFiles.map((file) => `- ${file}`)].join('\n') : undefined,
    request.risk?.length ? ['Risk:', ...request.risk.map((risk) => `- ${risk}`)].join('\n') : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}
