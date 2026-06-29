import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SessionError } from '../utils/errors.js';
import { createId } from '../utils/ids.js';
import { nowIso } from '../utils/time.js';
import { JsonlTranscript } from './JsonlTranscript.js';
import type { SessionEvent, SessionMode, SessionRecord } from './Session.js';
import { rehydrateSession } from './SessionRehydrator.js';

export interface TraceJsonExport {
  session: Omit<SessionRecord, 'events'>;
  events: SessionEvent[];
}

export class SessionStore {
  readonly dir: string;

  constructor(readonly workspaceRoot: string) {
    this.dir = path.join(workspaceRoot, '.vibe/sessions');
  }

  async create(input: { task: string; mode: SessionMode; model: string; parentSessionId?: string; resumePoint?: string }): Promise<SessionRecord> {
    await mkdir(this.dir, { recursive: true });
    const now = nowIso();
    const record: SessionRecord = {
      id: createId('s'),
      task: input.task,
      mode: input.mode,
      model: input.model,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      parentSessionId: input.parentSessionId,
      resumePoint: input.resumePoint,
      events: [],
    };
    await this.writeMetadata(record);
    await this.append(record.id, {
      type: 'session_start',
      sessionId: record.id,
      cwd: this.workspaceRoot,
      model: input.model,
    });
    return this.load(record.id);
  }

  async append(sessionId: string, event: SessionEvent): Promise<SessionEvent> {
    const withTime = { ...event, ts: event.ts ?? nowIso() };
    await new JsonlTranscript(this.transcriptPath(sessionId)).append(withTime);
    await this.updateMetadata(sessionId, (record) => ({
      ...record,
      updatedAt: withTime.ts!,
      status: event.type === 'final' ? 'complete' : event.type === 'error' || event.type === 'cancelled' ? 'failed' : record.status,
    }));
    return withTime;
  }

  async load(sessionId: string): Promise<SessionRecord> {
    const rawMetadata = await readFile(this.metadataPath(sessionId), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new SessionError(`Session not found: ${sessionId}`);
      throw error;
    });
    const metadata = JSON.parse(rawMetadata) as SessionRecord;
    const events = await new JsonlTranscript(this.transcriptPath(sessionId)).read();
    return { ...metadata, events };
  }

  async list(): Promise<SessionRecord[]> {
    await mkdir(this.dir, { recursive: true });
    const entries = await readdir(this.dir);
    const ids = entries.filter((entry) => entry.endsWith('.meta.json')).map((entry) => entry.replace('.meta.json', ''));
    const sessions = await Promise.all(ids.map((id) => this.load(id)));
    return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  }

  async remove(sessionId: string): Promise<SessionRecord> {
    const session = await this.load(sessionId);
    await Promise.all([this.removeFile(this.metadataPath(sessionId)), this.removeFile(this.transcriptPath(sessionId))]);
    return session;
  }

  async rename(sessionId: string, name: string): Promise<SessionRecord> {
    const trimmed = name.replace(/\s+/g, ' ').trim();
    if (!trimmed) throw new SessionError('Session name cannot be empty');
    const session = await this.load(sessionId);
    const renamed = { ...session, name: trimmed, events: [] };
    await this.writeMetadata(renamed);
    return this.load(sessionId);
  }

  async cleanCompleted(): Promise<SessionRecord[]> {
    const sessions = await this.list();
    const removed = sessions.filter((session) => this.isClosedSession(session));
    for (const session of removed) await this.remove(session.id);
    return removed;
  }

  async keepRecent(count: number): Promise<SessionRecord[]> {
    if (!Number.isFinite(count) || !Number.isInteger(count) || count < 0) throw new SessionError('Session keep count must be a non-negative integer');
    const keepCount = count;
    const sessions = await this.list();
    const removed = sessions.slice(keepCount);
    for (const session of removed) await this.remove(session.id);
    return removed;
  }

  async fork(sessionId: string, task: string): Promise<SessionRecord> {
    const parent = await this.load(sessionId);
    const forked = await this.create({ task, mode: parent.mode, model: parent.model });
    await this.append(forked.id, { type: 'fork', parentSessionId: sessionId, inheritedEvents: parent.events.length });
    return this.load(forked.id);
  }

  async exportMarkdown(sessionId: string): Promise<string> {
    const session = await this.load(sessionId);
    return [
      '# Vibe Session',
      '',
      `- Session: ${session.id}`,
      `- Task: ${session.task}`,
      `- Mode: ${session.mode}`,
      `- Model: ${session.model}`,
      '',
      '## Timeline',
      ...session.events.map((event) => `- ${event.type}: ${JSON.stringify(event)}`),
      '',
    ].join('\n');
  }

  async exportTraceJson(sessionId: string): Promise<TraceJsonExport> {
    const { events, ...session } = await this.load(sessionId);
    return { session, events };
  }

  private async writeMetadata(record: SessionRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.metadataPath(record.id), JSON.stringify({ ...record, events: [] }, null, 2));
  }

  private async updateMetadata(sessionId: string, update: (record: SessionRecord) => SessionRecord): Promise<void> {
    const rawMetadata = await readFile(this.metadataPath(sessionId), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new SessionError(`Session not found: ${sessionId}`);
      throw error;
    });
    const metadata = JSON.parse(rawMetadata) as SessionRecord;
    await this.writeMetadata(update(metadata));
  }

  private async removeFile(filePath: string): Promise<void> {
    await unlink(filePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }

  private isClosedSession(session: SessionRecord): boolean {
    return session.status !== 'running' || rehydrateSession(session).resumePoint === 'complete';
  }

  private metadataPath(sessionId: string): string {
    return path.join(this.dir, `${sessionId}.meta.json`);
  }

  private transcriptPath(sessionId: string): string {
    return path.join(this.dir, `${sessionId}.jsonl`);
  }
}
