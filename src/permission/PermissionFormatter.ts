import type { ApprovalRule } from './ApprovalStore.js';
import type { PermissionMode } from './PermissionPolicy.js';

export function formatPermissionRules(rules: ApprovalRule[]): string {
  if (rules.length === 0) return 'Permission rules: none';
  return ['Permission rules:', ...rules.map((rule) => `${rule.tool}\t${rule.decision}\t${rule.pattern || '*'}${rule.reason ? `\t${rule.reason}` : ''}`)].join('\n');
}

export function formatPermissionProfile(input: { mode: PermissionMode; rules: ApprovalRule[] }): string {
  const allow = input.rules.filter((rule) => rule.decision === 'allow').length;
  const deny = input.rules.filter((rule) => rule.decision === 'deny').length;
  const modeHint =
    input.mode === 'yolo'
      ? 'High trust: approval prompts are minimized; explicit deny rules and workspace path guards still apply.'
      : input.mode === 'auto-sandbox'
        ? 'Sandbox trust: sandboxable tools run without prompts only when the sandbox is enforced.'
        : input.mode === 'accept-edits'
          ? 'Edit trust: file edits are allowed without prompts; other ask-level tools still ask.'
          : 'Ask mode: ask-level and dangerous tools require approval.';
  return [
    'Permission Profile',
    `Mode: ${input.mode}`,
    modeHint,
    `Rules: ${allow} allow, ${deny} deny`,
    '',
    'Quick actions:',
    '/permissions trust  yolo mode; explicit deny rules still apply',
    '/permissions safe   ask mode + clear persistent rules',
    '',
    formatPermissionRules(input.rules),
  ].join('\n');
}
