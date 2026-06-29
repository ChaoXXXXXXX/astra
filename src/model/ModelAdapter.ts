import type { ToolDefinition } from '../tools/Tool.js';

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolCalls?: Array<{ id: string; name: string; input: unknown }>;
}

export interface ModelRequest {
  system: string;
  messages: ModelMessage[];
  tools: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export type ModelEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_call_delta'; id: string; partialInput: string }
  | { type: 'model_fallback'; from: string; to: string; reason: string }
  | { type: 'message_stop'; stopReason: string; usage?: TokenUsage }
  | { type: 'error'; error: string };

export interface ModelAdapter {
  name: string;
  streamChat(input: ModelRequest): AsyncIterable<ModelEvent>;
}
