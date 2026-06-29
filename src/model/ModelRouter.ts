import type { ModelAdapter, ModelEvent, ModelRequest } from './ModelAdapter.js';

export interface ModelRouterEntry {
  provider?: string;
  model: ModelAdapter;
}

export class ModelRouter implements ModelAdapter {
  readonly name: string;

  constructor(readonly entries: ModelRouterEntry[]) {
    if (entries.length === 0) throw new Error('ModelRouter requires at least one model');
    this.name = entries[0].model.name;
  }

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    let lastError: string | undefined;
    for (let index = 0; index < this.entries.length; index++) {
      const entry = this.entries[index];
      let emittedOutput = false;
      let failedBeforeOutput = false;
      for await (const event of entry.model.streamChat(input)) {
        if (event.type === 'error' && !emittedOutput) {
          lastError = event.error;
          failedBeforeOutput = true;
          break;
        }
        if (event.type !== 'message_stop') emittedOutput = true;
        yield event;
      }
      if (!failedBeforeOutput) return;
      const next = this.entries[index + 1];
      if (!next) break;
      yield {
        type: 'model_fallback',
        from: entry.model.name,
        to: next.model.name,
        reason: lastError ?? 'model failed before output',
      };
    }
    yield { type: 'error', error: lastError ?? 'all models failed before output' };
  }
}
