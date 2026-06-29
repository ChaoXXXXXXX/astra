import { readFile } from 'node:fs/promises';
import path from 'node:path';

export class VibeMdLoader {
  constructor(readonly workspaceRoot: string) {}

  load(): Promise<string> {
    return readFile(path.join(this.workspaceRoot, '.vibe/VIBE.md'), 'utf8').catch(() => '');
  }
}
