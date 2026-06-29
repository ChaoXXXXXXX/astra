import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readJsonlFile, writeJsonlLine } from '../utils/fs.js';
import { nowIso } from '../utils/time.js';
import { normalizeMemoryId, type MemoryScope, type ScopedMemoryEntry } from './MemoryScope.js';

export class ScopedMemoryStore {
  readonly dir: string;
  readonly indexFile: string;

  constructor(readonly workspaceRoot: string) {
    this.dir = path.join(workspaceRoot, '.vibe/memory');
    this.indexFile = path.join(this.dir, 'index.jsonl');
  }

  async add(input: { scope: MemoryScope; id?: string; content: string; source: string }): Promise<ScopedMemoryEntry> {
    const entry: ScopedMemoryEntry = {
      scope: input.scope,
      id: normalizeMemoryId(input.id),
      content: input.content,
      source: input.source,
      ts: nowIso(),
    };
    const file = this.scopeFile(entry.scope, entry.id);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${formatEntry(entry)}\n`, { flag: 'a' });
    await writeJsonlLine(this.indexFile, entry);
    return entry;
  }

  async list(): Promise<ScopedMemoryEntry[]> {
    return readJsonlFile<ScopedMemoryEntry>(this.indexFile);
  }

  async show(scope: MemoryScope, id?: string): Promise<string> {
    return readFile(this.scopeFile(scope, normalizeMemoryId(id)), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
  }

  async loadScopedText(input: { sessionId?: string; agentName?: string } = {}): Promise<string> {
    const parts = await Promise.all([
      this.show('project'),
      this.show('team'),
      input.agentName ? this.show('agent', input.agentName) : Promise.resolve(''),
      input.sessionId ? this.show('session', input.sessionId) : Promise.resolve(''),
    ]);
    return parts.filter((part) => part.trim()).join('\n');
  }

  private scopeFile(scope: MemoryScope, id?: string): string {
    if (scope === 'project') return path.join(this.dir, 'project.md');
    if (scope === 'team') return path.join(this.dir, 'team.md');
    if (scope === 'agent') return path.join(this.dir, 'agents', `${id ?? 'default'}.md`);
    return path.join(this.dir, 'sessions', `${id ?? 'default'}.md`);
  }
}

function formatEntry(entry: ScopedMemoryEntry): string {
  const label = entry.id ? `${entry.scope}:${entry.id}` : entry.scope;
  return `- [${entry.ts}] (${label}, ${entry.source}) ${entry.content}`;
}
