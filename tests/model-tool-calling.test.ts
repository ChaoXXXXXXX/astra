import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AgentRunner } from '../src/agent/AgentRunner.js';
import { AgentLoop } from '../src/agent/AgentLoop.js';
import { SystemPromptBuilder } from '../src/agent/SystemPromptBuilder.js';
import { CostEstimator } from '../src/cost/CostEstimator.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import { AnthropicAdapter } from '../src/model/AnthropicAdapter.js';
import { createModelAdapter } from '../src/model/ModelFactory.js';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../src/model/ModelAdapter.js';
import { ModelRouter } from '../src/model/ModelRouter.js';
import { OpenAICompatAdapter } from '../src/model/OpenAICompatAdapter.js';
import { SessionStore } from '../src/session/SessionStore.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-stage1-'));
  await writeFile(path.join(workspace, 'auth.ts'), 'export const login = () => "ok";\n');
  return workspace;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('stage 1 real model tool-calling loop', () => {
  test('SystemPromptBuilder reports prompt profile sections and token totals', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const context = await new ContextBuilder(workspace).build({ task: 'inspect login', mode: 'plan' });

    const result = new SystemPromptBuilder().buildWithReport(context, {
      profile: 'default',
      version: '1',
      appendSystemPrompt: 'Prefer concise answers.',
    });

    expect(result.prompt).toContain('You are Astra');
    expect(result.prompt).toContain('Default user-facing replies');
    expect(result.prompt).not.toContain('You are VibeCoder');
    expect(result.prompt).toContain('Prefer concise answers.');
    expect(result.report.profile).toBe('default');
    expect(result.report.version).toBe('1');
    expect(result.report.estimatedTokens).toBeGreaterThan(0);
    expect(result.report.sections.map((section) => section.name)).toEqual(
      expect.arrayContaining(['identity', 'repository_context', 'relevant_file_summaries']),
    );
  });

  test('CostEstimator calculates configured per-million token costs', () => {
    const estimator = new CostEstimator({
      currency: 'USD',
      pricing: [{ provider: 'mock', model: 'scripted', inputPerMillion: 1, outputPerMillion: 2 }],
    });

    const estimate = estimator.estimate({
      provider: 'mock',
      model: 'scripted',
      usage: { inputTokens: 1000, outputTokens: 2000 },
    });

    expect(estimate).toEqual({ currency: 'USD', inputCost: 0.001, outputCost: 0.004, totalCost: 0.005 });
  });

  test('ModelRouter falls back after a pre-output model error', async () => {
    const primary = new ErrorBeforeOutputModel('primary down');
    const fallback = new ScriptedMultiTurnModel();
    const router = new ModelRouter([
      { provider: 'mock', model: primary },
      { provider: 'mock', model: fallback },
    ]);

    const events = await collect(router.streamChat({ system: 'system', messages: [{ role: 'user', content: 'inspect' }], tools: [] }));

    expect(events).toContainEqual({ type: 'model_fallback', from: 'primary-error', to: 'scripted', reason: 'primary down' });
    expect(events).toContainEqual({ type: 'text_delta', text: 'Searching for login.\n' });
  });

  test('AgentLoop records prompt report and model usage with configured runtime settings', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const store = new SessionStore(workspace.root);
    const session = await store.create({ task: 'inspect login', mode: 'plan', model: 'usage-model' });
    await store.append(session.id, { type: 'user', content: 'inspect login' });
    const model = new UsageModel();
    const loop = new AgentLoop(model, new ContextBuilder(workspace), registry, new ToolExecutor(registry), store, undefined, {
      maxTokens: 1234,
      temperature: 0.7,
      prompt: { profile: 'default', version: '1' },
      cost: { currency: 'USD', pricing: [{ provider: 'mock', model: 'usage-model', inputPerMillion: 1, outputPerMillion: 2 }] },
    });

    await loop.run({ task: 'inspect login', mode: 'plan', sessionId: session.id });
    const loaded = await store.load(session.id);

    expect(model.requests[0].maxTokens).toBe(1234);
    expect(model.requests[0].temperature).toBe(0.7);
    expect(loaded.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'prompt', profile: 'default' }),
        expect.objectContaining({ type: 'model_usage', model: 'usage-model', cost: expect.objectContaining({ totalCost: 0.005 }) }),
      ]),
    );
  });

  test('AgentLoop batches tiny streaming text deltas before persisting events', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const store = new SessionStore(workspace.root);
    const session = await store.create({ task: 'stream many tiny deltas', mode: 'plan', model: 'tiny-delta' });
    await store.append(session.id, { type: 'user', content: 'stream many tiny deltas' });
    const observed: ModelEvent[] = [];
    const loop = new AgentLoop(new TinyDeltaModel(), new ContextBuilder(workspace), registry, new ToolExecutor(registry), store);

    await loop.run({
      task: 'stream many tiny deltas',
      mode: 'plan',
      sessionId: session.id,
      onEvent: (event) => {
        if (event.type === 'assistant_text') observed.push({ type: 'text_delta', text: String(event.content) });
      },
    });

    const loaded = await store.load(session.id);
    const persistedText = loaded.events.filter((event) => event.type === 'assistant_text').map((event) => String(event.content));
    const observedText = observed.map((event) => (event.type === 'text_delta' ? event.text : '')).join('');

    expect(persistedText.length).toBeLessThan(10);
    expect(persistedText.join('')).toBe('x'.repeat(120));
    expect(observedText).toBe('x'.repeat(120));
    expect(loaded.events.find((event) => event.type === 'final')?.summary).toBe('x'.repeat(120));
  });

  test('AgentLoop propagates abort signals to the model and stops after cancellation', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const store = new SessionStore(workspace.root);
    const session = await store.create({ task: 'cancel model stream', mode: 'plan', model: 'abort-aware' });
    await store.append(session.id, { type: 'user', content: 'cancel model stream' });
    const controller = new AbortController();
    const model = new AbortAwareModel(() => controller.abort());
    const loop = new AgentLoop(model, new ContextBuilder(workspace), registry, new ToolExecutor(registry), store);

    await loop.run({ task: 'cancel model stream', mode: 'plan', sessionId: session.id, signal: controller.signal } as any);
    const loaded = await store.load(session.id);

    expect(model.observedSignal).toBe(controller.signal);
    expect(loaded.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'cancelled' })]));
    expect(loaded.events).not.toEqual(expect.arrayContaining([expect.objectContaining({ type: 'assistant_text', content: 'late token\n' })]));
  });

  test('AgentLoop records cancellation when an aborted model stream throws AbortError', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const store = new SessionStore(workspace.root);
    const session = await store.create({ task: 'abort thrown stream', mode: 'plan', model: 'abort-throwing' });
    await store.append(session.id, { type: 'user', content: 'abort thrown stream' });
    const controller = new AbortController();
    const model = new AbortThrowingModel(() => controller.abort());
    const loop = new AgentLoop(model, new ContextBuilder(workspace), registry, new ToolExecutor(registry), store);

    await loop.run({ task: 'abort thrown stream', mode: 'plan', sessionId: session.id, signal: controller.signal });
    const loaded = await store.load(session.id);

    expect(loaded.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'cancelled' })]));
    expect(loaded.events).not.toEqual(expect.arrayContaining([expect.objectContaining({ type: 'model_error' })]));
  });

  test('AgentRunner returns the cancellation summary after an aborted turn', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const controller = new AbortController();
    const result = await new AgentRunner({
      workspace,
      model: new AbortAwareModel(() => controller.abort()),
    }).run({ task: 'cancel runner turn', mode: 'plan', signal: controller.signal });

    expect(result.summary).toBe('Agent run cancelled.');
    expect(result.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'cancelled' })]));
  });

  test('OpenAI-compatible adapter emits streaming text and reconstructed tool calls', async () => {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(
        [
          'data: {"choices":[{"delta":{"content":"I will inspect."}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"grep","arguments":"{\\"pattern\\""}}]}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":\\"login\\",\\"pathGlob\\":\\"**/*.ts\\"}"}}]}}]}\n\n',
          'data: {"choices":[{"finish_reason":"tool_calls","delta":{}}]}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    });
    const adapter = new OpenAICompatAdapter({
      name: 'deepseek-v4-pro',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'test-key',
      stream: true,
    });

    const events = await collect(
      adapter.streamChat({
        system: 'system',
        messages: [{ role: 'user', content: 'find login' }],
        tools: createBuiltinToolRegistry(new Workspace(await tempWorkspace())).list(),
      }),
    );

    expect(calls[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(calls[0].body.stream).toBe(true);
    expect(events).toContainEqual({ type: 'text_delta', text: 'I will inspect.' });
    expect(events).toContainEqual({
      type: 'tool_call',
      id: 'call_1',
      name: 'grep',
      input: { pattern: 'login', pathGlob: '**/*.ts' },
    });
    expect(events.at(-1)).toEqual({ type: 'message_stop', stopReason: 'tool_calls' });
  });

  test('OpenAI-compatible adapter yields text before the SSE response closes', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal('fetch', async () => {
      return new Response(
        new ReadableStream<Uint8Array>({
          start(streamController) {
            controller = streamController;
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    });
    const adapter = new OpenAICompatAdapter({
      name: 'deepseek-v4-pro',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'test-key',
      stream: true,
    });

    const iterator = adapter
      .streamChat({
        system: 'system',
        messages: [{ role: 'user', content: 'stream please' }],
        tools: [],
      })
      [Symbol.asyncIterator]();
    const first = iterator.next();
    await Promise.resolve();

    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'));
    const observed = await Promise.race([first, delay(25).then(() => 'timeout' as const)]);
    controller.close();
    if (observed === 'timeout') await first;

    expect(observed).toEqual({ done: false, value: { type: 'text_delta', text: 'Hello' } });
  });

  test('Anthropic adapter parses tool_use blocks into normalized model events', async () => {
    vi.stubGlobal('fetch', async () => {
      return new Response(
        JSON.stringify({
          content: [
            { type: 'text', text: 'Reading files.' },
            { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'auth.ts' } },
          ],
          stop_reason: 'tool_use',
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const adapter = new AnthropicAdapter({ name: 'anthropic-test', apiKey: 'test-key' });

    const events = await collect(
      adapter.streamChat({
        system: 'system',
        messages: [{ role: 'user', content: 'read auth' }],
        tools: createBuiltinToolRegistry(new Workspace(await tempWorkspace())).list(),
      }),
    );

    expect(events).toContainEqual({ type: 'text_delta', text: 'Reading files.' });
    expect(events).toContainEqual({ type: 'tool_call', id: 'toolu_1', name: 'read_file', input: { path: 'auth.ts' } });
    expect(events.at(-1)).toMatchObject({ type: 'message_stop', stopReason: 'tool_use' });
  });

  test('AgentLoop sends tool results back to the model for a second turn before finalizing', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const registry = createBuiltinToolRegistry(workspace);
    const store = new SessionStore(workspace.root);
    const session = await store.create({ task: 'inspect login', mode: 'plan', model: 'scripted' });
    await store.append(session.id, { type: 'user', content: 'inspect login' });
    const model = new ScriptedMultiTurnModel();
    const loop = new AgentLoop(model, new ContextBuilder(workspace), registry, new ToolExecutor(registry), store);

    await loop.run({ task: 'inspect login', mode: 'plan', sessionId: session.id });

    expect(model.requests).toHaveLength(2);
    expect(model.requests[1].messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'tool', toolCallId: 'call_1', content: expect.stringContaining('auth.ts') }),
      ]),
    );
    const loaded = await store.load(session.id);
    expect(loaded.events.map((event) => event.type)).toEqual(
      expect.arrayContaining(['tool_call', 'tool_result', 'final']),
    );
    expect(loaded.events.find((event) => event.type === 'final')?.summary).toContain('Found login implementation');
  });

  test('ModelFactory builds DeepSeek-compatible adapter from env without persisting the API key', () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'secret-from-env');

    const adapter = createModelAdapter({
      provider: 'openaiCompat',
      name: 'deepseek-v4-pro',
      baseUrl: 'https://api.deepseek.com',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      maxTokens: 8192,
      temperature: 0.2,
      stream: true,
    });

    expect(adapter).toBeInstanceOf(OpenAICompatAdapter);
    expect(JSON.stringify(adapter)).not.toContain('secret-from-env');
  });

  test('AgentRunner can use a configured real provider adapter instead of defaulting to MockAdapter', async () => {
    const workspace = new Workspace(await tempWorkspace());
    const model = new ScriptedMultiTurnModel();

    const result = await new AgentRunner({ workspace, model }).run({ task: 'inspect login', mode: 'plan' });

    expect(result.summary).toContain('Found login implementation');
    expect(model.requests.length).toBeGreaterThan(1);
  });
});

class ScriptedMultiTurnModel implements ModelAdapter {
  name = 'scripted';
  requests: ModelRequest[] = [];

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    this.requests.push(input);
    if (this.requests.length === 1) {
      yield { type: 'text_delta', text: 'Searching for login.\n' };
      yield { type: 'tool_call', id: 'call_1', name: 'grep', input: { pattern: 'login', pathGlob: '**/*.ts' } };
      yield { type: 'message_stop', stopReason: 'tool_calls' };
      return;
    }
    yield { type: 'text_delta', text: 'Found login implementation in auth.ts.\n' };
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}

class ErrorBeforeOutputModel implements ModelAdapter {
  name = 'primary-error';

  constructor(private readonly error: string) {}

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    yield { type: 'error', error: this.error };
  }
}

class UsageModel implements ModelAdapter {
  name = 'usage-model';
  requests: ModelRequest[] = [];

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    this.requests.push(input);
    yield { type: 'text_delta', text: 'Usage model completed.\n' };
    yield { type: 'message_stop', stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 } };
  }
}

class TinyDeltaModel implements ModelAdapter {
  name = 'tiny-delta';

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    for (let index = 0; index < 120; index += 1) {
      yield { type: 'text_delta', text: 'x' };
    }
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}

class AbortAwareModel implements ModelAdapter {
  name = 'abort-aware';
  observedSignal?: AbortSignal;

  constructor(private readonly abort: () => void) {}

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    this.observedSignal = (input as ModelRequest & { signal?: AbortSignal }).signal;
    yield { type: 'text_delta', text: 'before abort\n' };
    this.abort();
    yield { type: 'text_delta', text: 'late token\n' };
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}

class AbortThrowingModel implements ModelAdapter {
  name = 'abort-throwing';

  constructor(private readonly abort: () => void) {}

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    yield { type: 'text_delta', text: 'before abort\n' };
    this.abort();
    throw new DOMException('The operation was aborted.', 'AbortError');
  }
}

async function collect(iterable: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const events: ModelEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
