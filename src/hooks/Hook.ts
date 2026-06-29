import type { HookDecision, HookEvent } from './HookEvents.js';

export interface HookDefinition {
  matcher?: string;
  type: 'command' | 'inline';
  command?: string;
  decision?: HookDecision;
  message?: string;
  toolInput?: unknown;
  context?: string;
}

export interface HookConfig {
  hooks: Partial<Record<HookEvent, HookDefinition[]>>;
}
