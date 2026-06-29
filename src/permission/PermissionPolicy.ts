export type PermissionMode = 'ask' | 'accept-edits' | 'auto-sandbox' | 'yolo';
export type PermissionLevel = 'auto' | 'ask' | 'dangerous' | 'deny';
export type PermissionDecision = 'allow' | 'ask' | 'deny';

export interface PermissionCheck {
  decision: PermissionDecision;
  reason: string;
}
