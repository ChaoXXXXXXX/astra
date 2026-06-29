import type { SessionStore } from '../session/SessionStore.js';

export class TraceLogger {
  constructor(
    readonly store: SessionStore,
    readonly sessionId: string,
  ) {}

  log(type: string, payload: Record<string, unknown>) {
    return this.store.append(this.sessionId, { type, ...payload });
  }
}
