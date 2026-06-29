export type BackgroundTaskStatus = 'running' | 'complete' | 'failed' | 'cancelled';
export type BackgroundTaskType = 'agent' | 'shell' | 'workflow' | 'mcp';

export interface BackgroundTaskEvent {
  type: string;
  ts?: string;
  message?: string;
  [key: string]: unknown;
}

export interface BackgroundTaskRecord {
  id: string;
  type: BackgroundTaskType;
  title: string;
  status: BackgroundTaskStatus;
  worker?: string;
  parentSessionId?: string;
  parentTaskId?: string;
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
  summary?: string;
  events: BackgroundTaskEvent[];
}

export interface CreateBackgroundTaskInput {
  type: BackgroundTaskType;
  title: string;
  worker?: string;
  parentSessionId?: string;
  parentTaskId?: string;
  sessionId?: string;
}
