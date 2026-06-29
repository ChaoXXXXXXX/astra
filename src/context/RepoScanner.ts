import type { Workspace } from '../workspace/Workspace.js';

export class RepoScanner {
  constructor(readonly workspace: Workspace) {}

  scan(pattern = '**/*'): Promise<string[]> {
    return this.workspace.listFiles(pattern);
  }
}
