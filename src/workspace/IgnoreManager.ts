import { readFile } from 'node:fs/promises';
import path from 'node:path';
import ignore from 'ignore';

export class IgnoreManager {
  constructor(readonly workspaceRoot: string) {}

  async load(): Promise<(file: string) => boolean> {
    const ig = ignore();
    ig.add(['node_modules/**', 'dist/**', '.vibe/cache/**', '.vibe/sessions/**', '.vibe/traces/**']);
    for (const file of ['.gitignore', '.vibeignore']) {
      const raw = await readFile(path.join(this.workspaceRoot, file), 'utf8').catch(() => '');
      if (raw) ig.add(raw);
    }
    return (file: string) => !ig.ignores(file);
  }
}
