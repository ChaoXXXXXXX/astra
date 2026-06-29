import type { ModelAdapter, ModelEvent, ModelRequest } from './ModelAdapter.js';

export interface MockToolCall {
  id: string;
  name: string;
  input: unknown;
}

export class MockAdapter implements ModelAdapter {
  readonly name = 'mock';
  private requests = 0;

  constructor(private readonly script: ModelEvent[] = []) {}

  static forToolLoop(toolCalls: MockToolCall[]): MockAdapter {
    return new MockAdapter([
      { type: 'text_delta', text: 'Mock agent is gathering context.\n' },
      ...toolCalls.map((call): ModelEvent => ({ type: 'tool_call', ...call })),
      { type: 'text_delta', text: 'Mock agent completed after tool results.\n' },
      { type: 'message_stop', stopReason: 'end_turn' },
    ]);
  }

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    void input;
    this.requests += 1;
    if (this.requests > 1 && input.messages.some((message) => message.role === 'tool')) {
      yield { type: 'text_delta', text: 'Mock agent completed after tool results.\n' };
      yield { type: 'message_stop', stopReason: 'end_turn' };
      return;
    }
    if (this.script.length === 0) {
      yield { type: 'text_delta', text: 'Mock agent completed without tool calls.\n' };
      yield { type: 'message_stop', stopReason: 'end_turn' };
      return;
    }
    for (const event of this.script) {
      yield event;
    }
  }
}
