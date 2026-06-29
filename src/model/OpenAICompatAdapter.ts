import { formatOpenAITools } from '../tools/format/openai.js';
import type { ModelAdapter, ModelEvent, ModelRequest } from './ModelAdapter.js';

export interface OpenAICompatOptions {
  name: string;
  baseUrl: string;
  apiKey?: string;
  stream?: boolean;
}

export class OpenAICompatAdapter implements ModelAdapter {
  readonly name: string;

  constructor(private readonly options: OpenAICompatOptions) {
    this.name = options.name;
  }

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    const stream = this.options.stream ?? true;
    const response = await fetch(`${this.options.baseUrl.replace(/\/$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
      },
      signal: input.signal,
      body: JSON.stringify({
        model: this.options.name,
        stream,
        temperature: input.temperature ?? 0.2,
        max_tokens: input.maxTokens,
        messages: [
          { role: 'system', content: input.system },
          ...input.messages.map(formatOpenAIMessage),
        ],
        tools: formatOpenAITools(input.tools),
      }),
    });
    if (!response.ok) {
      yield { type: 'error', error: `OpenAI-compatible request failed: ${response.status} ${await response.text()}` };
      return;
    }
    if (stream) {
      yield* this.parseStreamingResponse(response);
      return;
    }
    const body = (await response.json()) as any;
    const message = body.choices?.[0]?.message;
    if (message?.content) yield { type: 'text_delta', text: message.content };
    for (const call of message?.tool_calls ?? []) {
      yield {
        type: 'tool_call',
        id: call.id,
        name: call.function?.name,
        input: JSON.parse(call.function?.arguments || '{}'),
      };
    }
    yield { type: 'message_stop', stopReason: body.choices?.[0]?.finish_reason ?? 'stop', usage: body.usage };
  }

  toJSON(): Record<string, string> {
    return { name: this.name, provider: 'openaiCompat' };
  }

  private async *parseStreamingResponse(response: Response): AsyncIterable<ModelEvent> {
    const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();
    let stopReason = 'stop';
    for await (const payload of readSsePayloads(response)) {
      if (payload === '[DONE]') break;
      const parsed = JSON.parse(payload) as any;
      const choice = parsed.choices?.[0];
      const delta = choice?.delta ?? {};
      if (choice?.finish_reason) stopReason = choice.finish_reason;
      if (delta.content) yield { type: 'text_delta', text: delta.content };
      for (const call of delta.tool_calls ?? []) {
        const index = call.index ?? 0;
        const existing = toolCalls.get(index) ?? { id: call.id ?? `call_${index}`, name: '', arguments: '' };
        existing.id = call.id ?? existing.id;
        existing.name = call.function?.name ?? existing.name;
        if (call.function?.arguments) {
          existing.arguments += call.function.arguments;
          yield { type: 'tool_call_delta', id: existing.id, partialInput: call.function.arguments };
        }
        toolCalls.set(index, existing);
      }
    }
    for (const call of [...toolCalls.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      yield {
        type: 'tool_call',
        id: call.id,
        name: call.name,
        input: parseToolArguments(call.arguments),
      };
    }
    yield { type: 'message_stop', stopReason };
  }
}

async function* readSsePayloads(response: Response): AsyncIterable<string> {
  if (!response.body) {
    yield* readSsePayloadsFromText(await response.text());
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      const drained = drainCompleteSseBlocks(buffer);
      buffer = drained.remaining;
      yield* drained.payloads;
    }
  } finally {
    reader.releaseLock();
  }
  buffer += decoder.decode();
  buffer = buffer.replace(/\r\n/g, '\n');
  yield* readSsePayloadsFromText(buffer);
}

function* readSsePayloadsFromText(text: string): Iterable<string> {
  const drained = drainCompleteSseBlocks(text.replace(/\r\n/g, '\n'));
  yield* drained.payloads;
  const finalPayload = payloadFromSseBlock(drained.remaining);
  if (finalPayload) yield finalPayload;
}

function drainCompleteSseBlocks(text: string): { payloads: string[]; remaining: string } {
  const payloads: string[] = [];
  let remaining = text;
  let boundary = remaining.indexOf('\n\n');
  while (boundary !== -1) {
    const block = remaining.slice(0, boundary);
    const payload = payloadFromSseBlock(block);
    if (payload) payloads.push(payload);
    remaining = remaining.slice(boundary + 2);
    boundary = remaining.indexOf('\n\n');
  }
  return { payloads, remaining };
}

function payloadFromSseBlock(block: string): string | undefined {
  const dataLines = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim());
  if (dataLines.length === 0) return undefined;
  return dataLines.join('\n');
}

function parseToolArguments(raw: string): unknown {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

function formatOpenAIMessage(message: ModelRequest['messages'][number]): Record<string, unknown> {
  return {
    role: message.role,
    content: message.content,
    ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
    ...(message.toolCalls
      ? {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: {
              name: call.name,
              arguments: JSON.stringify(call.input ?? {}),
            },
          })),
        }
      : {}),
  };
}
