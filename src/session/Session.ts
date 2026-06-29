export type SessionMode = 'plan' | 'act' | 'auto' | 'chat';

export interface SessionEvent {
  type: string;
  ts?: string;
  [key: string]: unknown;
}

export interface SessionRecord {
  id: string;
  name?: string;
  task: string;
  mode: SessionMode;
  model: string;
  createdAt: string;
  updatedAt: string;
  status: 'running' | 'complete' | 'failed' | 'forked';
  parentSessionId?: string;
  resumePoint?: string;
  events: SessionEvent[];
}
