export type CommandDecision = 'auto' | 'ask' | 'deny';

export interface CommandClassification {
  decision: CommandDecision;
  reason: string;
}

const defaultReadOnly = ['ls', 'pwd', 'cat', 'git status', 'git diff', 'git log'];
const defaultAsk = ['npm test', 'pnpm test', 'mvn test', 'pytest', 'go test ./...', 'npm run build'];
const defaultDeny = ['rm -rf /', 'sudo *', 'chmod 777 *', 'curl * | sh', 'wget * | sh', 'ssh *', 'scp *'];

export class CommandClassifier {
  constructor(
    private readonly policy = {
      autoAllowReadOnly: defaultReadOnly,
      ask: defaultAsk,
      denyPatterns: defaultDeny,
    },
  ) {}

  classify(command: string): CommandClassification {
    const normalized = command.trim().replace(/\s+/g, ' ');
    if (this.policy.denyPatterns.some((pattern) => commandPatternMatch(pattern, normalized))) {
      return { decision: 'deny', reason: 'Command matches a dangerous deny pattern' };
    }
    if (this.policy.autoAllowReadOnly.some((pattern) => commandPatternMatch(pattern, normalized))) {
      return { decision: 'auto', reason: 'Read-only command' };
    }
    if (this.policy.ask.some((pattern) => commandPatternMatch(pattern, normalized))) {
      return { decision: 'ask', reason: 'Verification/build command requires approval' };
    }
    if (/\b(curl|wget|npm install|pnpm add|ssh|scp)\b/.test(normalized)) {
      return { decision: 'ask', reason: 'Network or dependency command requires approval' };
    }
    return { decision: 'ask', reason: 'Command requires approval by default' };
  }
}

function commandPatternMatch(pattern: string, command: string): boolean {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('*', '.*');
  return new RegExp(`^${escaped}(\\s.*)?$`).test(command);
}
