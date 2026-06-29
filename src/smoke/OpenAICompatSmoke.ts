import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelAdapter, ModelEvent } from '../model/ModelAdapter.js';
import { OpenAICompatAdapter } from '../model/OpenAICompatAdapter.js';
import { createBuiltinToolRegistry } from '../tools/builtin/index.js';
import { ToolExecutor } from '../tools/ToolExecutor.js';
import { Workspace } from '../workspace/Workspace.js';

export type SmokeConfigResult =
  | {
      ok: true;
      config: {
        model: string;
        baseUrl: string;
        apiKeyEnv: string;
      };
    }
  | { ok: false; message: string };

export interface ResolveSmokeConfigInput {
  env: NodeJS.ProcessEnv;
  providerPrefix: string;
  defaultModel: string;
  defaultBaseUrl: string;
}

export interface ToolCallingSmokeInput {
  workspaceRoot?: string;
  model: ModelAdapter;
}

export interface ToolCallingSmokeResult {
  ok: boolean;
  toolCall?: { id: string; name: string; input: unknown };
  toolResultPreview?: string;
  error?: string;
}

export function resolveOpenAICompatSmokeConfig(input: ResolveSmokeConfigInput): SmokeConfigResult {
  const apiKeyEnv = `${input.providerPrefix}_API_KEY`;
  if (!input.env[apiKeyEnv]) {
    return { ok: false, message: `${apiKeyEnv} is not set. Export it before running this smoke test.` };
  }
  return {
    ok: true,
    config: {
      model: input.env[`${input.providerPrefix}_MODEL`] ?? input.defaultModel,
      baseUrl: input.env[`${input.providerPrefix}_BASE_URL`] ?? input.defaultBaseUrl,
      apiKeyEnv,
    },
  };
}

export function createOpenAICompatSmokeModel(input: {
  model: string;
  baseUrl: string;
  apiKey: string;
}): ModelAdapter {
  return new OpenAICompatAdapter({
    name: input.model,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey,
    stream: true,
  });
}

export async function createDefaultSmokeWorkspace(): Promise<string> {
  const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'vibe-openai-compat-smoke-'));
  await writeFile(path.join(workspaceRoot, 'auth.ts'), 'export function login(username: string) { return username.trim(); }\n');
  return workspaceRoot;
}

export async function runToolCallingSmoke(input: ToolCallingSmokeInput): Promise<ToolCallingSmokeResult> {
  const workspaceRoot = input.workspaceRoot ?? (await createDefaultSmokeWorkspace());
  const workspace = new Workspace(workspaceRoot);
  const registry = createBuiltinToolRegistry(workspace);
  const grepTool = registry.get('grep');
  const events: ModelEvent[] = [];

  for await (const event of input.model.streamChat({
    system: [
      'You are running a tool-calling smoke test.',
      'You must call the grep tool exactly once with pattern "login" and pathGlob "**/*.ts".',
      'Do not answer directly before calling the tool.',
    ].join('\n'),
    messages: [{ role: 'user', content: 'Call grep now to find the login symbol.' }],
    tools: [grepTool],
    maxTokens: 512,
    temperature: 0,
  })) {
    events.push(event);
  }

  const modelError = events.find((event): event is Extract<ModelEvent, { type: 'error' }> => event.type === 'error');
  if (modelError) return { ok: false, error: bounded(modelError.error) };

  const toolCall = events.find((event): event is Extract<ModelEvent, { type: 'tool_call' }> => event.type === 'tool_call');
  if (!toolCall) {
    const text = events
      .filter((event): event is Extract<ModelEvent, { type: 'text_delta' }> => event.type === 'text_delta')
      .map((event) => event.text)
      .join('');
    return {
      ok: false,
      error: `Model did not return a tool_call. Text preview: ${bounded(text || '(empty)', 500)}`,
    };
  }

  if (toolCall.name !== 'grep') {
    return { ok: false, error: `Expected model to call grep, got ${toolCall.name}` };
  }

  const result = await new ToolExecutor(registry).execute(toolCall.name, toolCall.input, { workspace });
  if (result.isError || !result.content.includes('auth.ts')) {
    return { ok: false, toolCall, error: `grep tool result did not include auth.ts: ${bounded(result.content)}` };
  }

  return {
    ok: true,
    toolCall,
    toolResultPreview: bounded(result.content.split('\n')[0] ?? result.content, 500),
  };
}

export function formatSmokeResult(result: ToolCallingSmokeResult): string {
  if (!result.ok) {
    return `OpenAI-compatible streaming tool-calling smoke test failed.\n${bounded(result.error ?? 'Unknown failure')}`;
  }
  return [
    'OpenAI-compatible streaming tool-calling smoke test passed.',
    `tool_call: ${result.toolCall?.name}`,
    `tool_input: ${bounded(JSON.stringify(result.toolCall?.input ?? {}), 500)}`,
    `tool_result: ${result.toolResultPreview ?? ''}`,
  ].join('\n');
}

function bounded(value: string, max = 800): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.floor(max / 2))}\n... truncated ...\n${value.slice(-Math.floor(max / 2))}`;
}
