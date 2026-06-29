import type { z } from 'zod';
import type { PermissionLevel } from '../permission/PermissionPolicy.js';
import type { Workspace } from '../workspace/Workspace.js';

export interface ToolContext {
  workspace: Workspace;
  sessionId?: string;
  signal?: AbortSignal;
}

export interface ToolResult<T = unknown> {
  isError?: boolean;
  content: string;
  data?: T;
  metadata?: Record<string, unknown>;
}

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  permission: PermissionLevel;
  readOnly: boolean;
  sandboxable?: boolean;
  timeoutMs?: number;
  examples?: Array<{ input: TInput; output: TOutput }>;
  execute(input: TInput, ctx: ToolContext): Promise<ToolResult<TOutput>>;
}
