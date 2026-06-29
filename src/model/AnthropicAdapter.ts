import { formatAnthropicTools } from '../tools/format/anthropic.js';
import type { ModelAdapter, ModelEvent, ModelRequest } from './ModelAdapter.js';

export class AnthropicAdapter implements ModelAdapter {
  readonly name: string;

  constructor(private readonly options: { name: string; apiKey?: string; baseUrl?: string }) {
    this.name = options.name;
  }

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    const response = await fetch(`${this.options.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(this.options.apiKey ? { 'x-api-key': this.options.apiKey } : {}),
      },
      signal: input.signal,
      body: JSON.stringify({
        model: this.options.name,
        max_tokens: input.maxTokens ?? 8192,
        temperature: input.temperature ?? 0.2,
        system: input.system,
        messages: input.messages
          .filter((message) => message.role !== 'system')
          .map((message) => ({
            role: message.role === 'tool' ? 'user' : message.role,
            content:
              message.role === 'tool'
                ? `Tool result ${message.toolCallId ?? ''}:\n${message.content}`
                : message.content,
          })),
        tools: formatAnthropicTools(input.tools),
      }),
    });
    if (!response.ok) {
      yield { type: 'error', error: `Anthropic request failed: ${response.status} ${await response.text()}` };
      return;
    }
    const body = (await response.json()) as any;
    for (const block of body.content ?? []) {
      if (block.type === 'text') yield { type: 'text_delta', text: block.text };
      if (block.type === 'tool_use') yield { type: 'tool_call', id: block.id, name: block.name, input: block.input };
    }
    yield { type: 'message_stop', stopReason: body.stop_reason ?? 'stop', usage: body.usage };
  }
}
