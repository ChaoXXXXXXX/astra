import type { SessionStore } from './SessionStore.js';

export class ForkService {
  constructor(readonly store: SessionStore) {}

  fork(id: string, task: string) {
    return this.store.fork(id, task);
  }
}
