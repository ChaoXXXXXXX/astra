export type HookEvent =
  | 'SessionStart'
  | 'SessionEnd'
  | 'UserPromptSubmit'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PrePatchApply'
  | 'PostPatchApply'
  | 'PostEdit'
  | 'PreCommand'
  | 'PostCommand'
  | 'Notification'
  | 'PreCompact'
  | 'PostCompact'
  | 'MemoryProposal';

export type HookDecision = 'allow' | 'ask' | 'deny' | 'modify_input' | 'append_context';

export interface HookResult {
  decision: HookDecision;
  message?: string;
  toolInput?: unknown;
  context?: string;
  matched?: boolean;
}
