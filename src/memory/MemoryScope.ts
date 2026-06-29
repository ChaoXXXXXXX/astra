export type MemoryScope = 'project' | 'team' | 'agent' | 'session';

export interface ScopedMemoryEntry {
  scope: MemoryScope;
  id?: string;
  content: string;
  source: string;
  ts: string;
}

export function normalizeMemoryId(id: string | undefined): string | undefined {
  if (!id) return undefined;
  return id.replace(/[^A-Za-z0-9_.-]/g, '_');
}
