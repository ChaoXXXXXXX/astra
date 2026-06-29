import type { SessionStore } from './SessionStore.js';
import type { SessionRecord } from './Session.js';
import { buildSessionRecoveryReport, type SessionRecoveryReport } from './SessionRecovery.js';
import { rehydrateSession, type RehydratedSessionState } from './SessionRehydrator.js';

export interface ResumeResult {
  session: SessionRecord;
  recovery: SessionRecoveryReport;
  rehydrated: RehydratedSessionState;
  resumePrompt: string;
}

export interface FollowUpResult extends ResumeResult {
  parent: SessionRecord;
}

export class ResumeService {
  constructor(readonly store: SessionStore) {}

  async resume(id: string): Promise<ResumeResult> {
    const session = await this.store.load(id);
    const rehydrated = rehydrateSession(session);
    return {
      session,
      recovery: buildSessionRecoveryReport(session),
      rehydrated,
      resumePrompt: rehydrated.resumePrompt,
    };
  }

  async recoveryReport(id: string): Promise<SessionRecoveryReport> {
    return buildSessionRecoveryReport(await this.store.load(id));
  }

  async createFollowUp(id: string, options: { force?: boolean } = {}): Promise<FollowUpResult> {
    const parent = await this.store.load(id);
    const rehydrated = rehydrateSession(parent, { forceCompleted: options.force });
    const recovery = buildSessionRecoveryReport(parent);
    if (!rehydrated.continuable && !options.force) {
      throw new Error(`Session is not continuable: ${id}`);
    }
    const session = await this.store.create({
      task: `Resume session ${id}: ${parent.task}`,
      mode: parent.mode,
      model: parent.model,
      parentSessionId: id,
      resumePoint: rehydrated.resumePoint,
    });
    await this.store.append(session.id, {
      type: 'resume_from',
      parentSessionId: id,
      resumePoint: rehydrated.resumePoint,
      pendingToolCalls: rehydrated.pendingToolCalls.length,
      warnings: recovery.warnings.length,
    });
    return {
      parent,
      session: await this.store.load(session.id),
      recovery,
      rehydrated,
      resumePrompt: rehydrated.resumePrompt,
    };
  }
}
