import type { SessionStore } from '../session/SessionStore.js';
import { TraceFormatter } from './TraceFormatter.js';

export class TraceReader {
  constructor(readonly store: SessionStore) {}

  async timeline(sessionId: string): Promise<string> {
    const session = await this.store.load(sessionId);
    return new TraceFormatter().text(session);
  }
}
