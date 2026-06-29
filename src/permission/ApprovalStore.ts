export interface ApprovalRule {
  tool: string;
  pattern: string;
  decision: 'allow' | 'deny';
  reason?: string;
}

export class ApprovalStore {
  private readonly rules: ApprovalRule[] = [];

  constructor(rules: ApprovalRule[] = []) {
    this.rules.push(...rules);
  }

  add(rule: ApprovalRule): void {
    this.rules.push(rule);
  }

  find(tool: string, input?: unknown): ApprovalRule | undefined {
    const matches = this.rules.filter((rule) => rule.tool === tool && matchesPattern(rule.pattern, input));
    return matches.find((rule) => rule.decision === 'deny') ?? matches.find((rule) => rule.decision === 'allow');
  }
}

function matchesPattern(pattern: string, input: unknown): boolean {
  if (!pattern || pattern === '*') return true;
  const haystack = typeof input === 'string' ? input : JSON.stringify(input ?? {});
  return haystack.includes(pattern);
}
