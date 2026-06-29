import type { ScopedMemoryEntry } from './MemoryScope.js';

export function formatMemoryList(entries: ScopedMemoryEntry[]): string {
  if (entries.length === 0) return 'Memory: none';
  return ['Memory:', ...entries.map((entry) => `${entry.scope}\t${entry.id ?? '-'}\t${entry.ts}\t${entry.content}`)].join('\n');
}
