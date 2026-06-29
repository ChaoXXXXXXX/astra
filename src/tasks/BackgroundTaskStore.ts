import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createId } from '../utils/ids.js';
import { nowIso } from '../utils/time.js';
import type { BackgroundTaskEvent, BackgroundTaskRecord, CreateBackgroundTaskInput } from './BackgroundTask.js';

export class BackgroundTaskStore {
  readonly dir: string;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(readonly workspaceRoot: string) {
    this.dir = path.join(workspaceRoot, '.vibe/tasks');
  }

  async create(input: CreateBackgroundTaskInput): Promise<BackgroundTaskRecord> {
    const now = nowIso();
    const record: BackgroundTaskRecord = {
      id: createId('task'),
      type: input.type,
      title: input.title,
      status: 'running',
      worker: input.worker,
      parentSessionId: input.parentSessionId,
      parentTaskId: input.parentTaskId,
      sessionId: input.sessionId,
      createdAt: now,
      updatedAt: now,
      events: [{ type: 'created', ts: now, message: input.title }],
    };
    await this.write(record);
    return record;
  }

  async load(id: string): Promise<BackgroundTaskRecord> {
    const raw = await readFile(this.filePath(id), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new Error(`Task not found: ${id}`);
      throw error;
    });
    return JSON.parse(raw) as BackgroundTaskRecord;
  }

  async list(): Promise<BackgroundTaskRecord[]> {
    await mkdir(this.dir, { recursive: true });
    const entries = await readdir(this.dir);
    const tasks = await Promise.all(
      entries
        .filter((entry) => entry.endsWith('.json'))
        .map((entry) => this.loadForList(entry.replace(/\.json$/, ''))),
    );
    return tasks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async appendEvent(id: string, event: BackgroundTaskEvent): Promise<BackgroundTaskRecord> {
    return this.update(id, (record) => {
      const withTime = { ...event, ts: event.ts ?? nowIso() };
      return {
        ...record,
        updatedAt: withTime.ts,
        events: [...record.events, withTime],
      };
    });
  }

  async complete(id: string, input: { summary?: string; sessionId?: string } = {}): Promise<BackgroundTaskRecord> {
    return this.update(id, (record) => {
      if (record.status === 'cancelled') return record;
      const event = { type: 'completed', message: input.summary, ts: nowIso() };
      return {
        ...record,
        status: 'complete' as const,
        summary: input.summary ?? record.summary,
        sessionId: input.sessionId ?? record.sessionId,
        updatedAt: event.ts,
        events: [...record.events, event],
      };
    });
  }

  async fail(id: string, input: { summary?: string; error?: string } = {}): Promise<BackgroundTaskRecord> {
    return this.update(id, (record) => {
      if (record.status === 'cancelled') return record;
      const event = { type: 'failed', message: input.summary ?? input.error, error: input.error, ts: nowIso() };
      return {
        ...record,
        status: 'failed' as const,
        summary: input.summary ?? input.error ?? record.summary,
        updatedAt: event.ts,
        events: [...record.events, event],
      };
    });
  }

  async cancel(id: string, input: { summary?: string } = {}): Promise<BackgroundTaskRecord> {
    const cancelled = await this.update(id, (record) => {
      const event = { type: 'cancelled', message: input.summary ?? 'Cancelled by user', ts: nowIso() };
      return {
        ...record,
        status: 'cancelled' as const,
        summary: input.summary ?? record.summary,
        updatedAt: event.ts,
        events: [...record.events, event],
      };
    });
    await this.cancelChildren(id, input);
    return cancelled;
  }

  async isCancelled(id: string): Promise<boolean> {
    return (await this.load(id)).status === 'cancelled';
  }

  private async write(record: BackgroundTaskRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = this.filePath(record.id);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, JSON.stringify(record, null, 2));
    await rename(temp, file);
  }

  private async update(id: string, updater: (record: BackgroundTaskRecord) => BackgroundTaskRecord): Promise<BackgroundTaskRecord> {
    return this.withLock(id, async () => {
      const record = await this.load(id);
      const next = updater(record);
      await this.write(next);
      return next;
    });
  }

  private async withLock<T>(id: string, run: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    this.locks.set(id, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(id) === next) this.locks.delete(id);
    }
  }

  private async loadForList(id: string): Promise<BackgroundTaskRecord> {
    try {
      return await this.load(id);
    } catch (error) {
      const now = nowIso();
      return {
        id,
        type: 'workflow',
        title: `corrupt task file: ${id}`,
        status: 'failed',
        worker: 'TaskStore',
        createdAt: now,
        updatedAt: now,
        summary: error instanceof Error ? error.message : String(error),
        events: [{ type: 'corrupt_task_file', ts: now, message: error instanceof Error ? error.message : String(error) }],
      };
    }
  }

  private filePath(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }

  private async cancelChildren(id: string, input: { summary?: string }): Promise<void> {
    const tasks = await this.list();
    const children = tasks.filter((task) => task.parentTaskId === id && task.status === 'running');
    await Promise.all(children.map((child) => this.cancel(child.id, input)));
  }
}
