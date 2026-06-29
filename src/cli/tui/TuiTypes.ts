import type { Readable, Writable } from 'node:stream';
import type { SubagentName } from '../../agent/SubagentRunner.js';
import type { ApprovalPrompt } from '../ui/approvalPrompt.js';
import type { AgentRunnerResult } from '../../agent/AgentRunner.js';
import type { ModelMessage } from '../../model/ModelAdapter.js';
import type { SessionEvent, SessionMode, SessionRecord } from '../../session/Session.js';
import type { ResumePoint } from '../../session/SessionRehydrator.js';
import type { PermissionMode } from '../../permission/PermissionPolicy.js';

export interface TuiSnapshot {
  workspace: string;
  provider: string;
  model: string;
  sandbox: string;
  permissionMode?: PermissionMode;
  sessions: number;
  mcpServers: number;
  plugins: number;
  activeSessionId?: string;
}

export type TuiPanelId =
  | 'dashboard'
  | 'timeline'
  | 'palette'
  | 'workspace'
  | 'status'
  | 'sessions'
  | 'resume'
  | 'trace'
  | 'context'
  | 'mcp'
  | 'plugins'
  | 'models'
  | 'tasks'
  | 'agents'
  | 'checkpoints'
  | 'sandbox'
  | 'permissions'
  | 'memory'
  | 'cost';

export interface TuiTimelineItem {
  id?: string;
  role: 'user' | 'assistant' | 'event' | 'system';
  text: string;
}

export type TuiSessionSummary = Pick<SessionRecord, 'id' | 'name' | 'status' | 'mode' | 'updatedAt' | 'task'>;

export interface TuiResumeSummary {
  sessionId: string;
  task: string;
  continuable: boolean;
  resumePoint: ResumePoint;
  reconstructedMessages: number;
  pendingToolCalls: number;
  warnings: string[];
  messages: ModelMessage[];
}

export interface TuiAgentInput {
  mode: SessionMode;
  task: string;
  sessionId?: string;
  initialMessages?: ModelMessage[];
  resumePrompt?: string;
  onEvent?: (event: SessionEvent) => void | Promise<void>;
  signal?: AbortSignal;
}

export type TuiPermissionAction =
  | { action: 'allow'; tool: string; pattern: string }
  | { action: 'deny'; tool: string; pattern: string }
  | { action: 'clear' }
  | { action: 'mode'; mode: PermissionMode }
  | { action: 'profile'; profile: 'trust' | 'safe' };

export type TuiSessionManagementAction =
  | { action: 'remove'; id: string }
  | { action: 'clean' }
  | { action: 'keep'; count: number }
  | { action: 'rename'; id: string; name: string };

export interface TuiWorkbenchOptions {
  lines?: string[];
  input?: Readable;
  output?: Writable;
  write?: (message: string) => void;
  writeRaw?: (message: string) => void;
  loadSnapshot: () => Promise<TuiSnapshot>;
  statusReport: () => Promise<string>;
  workspaceReport?: () => Promise<string>;
  addWorkspaceDirectory?: (directory: string) => Promise<string>;
  listSessions: () => Promise<TuiSessionSummary[]>;
  manageSessions?: (action: TuiSessionManagementAction) => Promise<string>;
  resumeSession: (sessionId: string) => Promise<TuiResumeSummary>;
  traceReport: (sessionId: string) => Promise<string>;
  contextReport: (task: string) => Promise<string>;
  mcpReport: () => Promise<string>;
  pluginsReport: () => Promise<string>;
  modelsReport: () => Promise<string>;
  tasksReport: () => Promise<string>;
  checkpointsReport?: (checkpointId?: string) => Promise<string>;
  checkpointDiffReport?: (checkpointId: string) => Promise<string>;
  restoreCheckpoint?: (checkpointId: string) => Promise<string>;
  sandboxReport?: (action?: 'enable' | 'disable' | 'status' | 'verify') => Promise<string>;
  agentsReport?: (taskId?: string, view?: 'detail' | 'compare') => Promise<string>;
  agentProfilesReport?: () => Promise<string>;
  fileMentionsReport?: () => Promise<string[]>;
  runAgents?: (task: string, agents?: SubagentName[]) => Promise<string>;
  cancelAgentTask?: (taskId: string) => Promise<string>;
  permissionsReport: () => Promise<string>;
  updatePermissions?: (action: TuiPermissionAction) => Promise<string>;
  memoryReport: () => Promise<string>;
  costReport: (sessionId: string) => Promise<string>;
  runAgent: (input: TuiAgentInput) => Promise<AgentRunnerResult>;
  installApprovalPrompt?: (prompt: ApprovalPrompt | undefined) => void;
}

export interface ActiveTuiSession {
  sessionId: string;
  messages?: ModelMessage[];
}
