import { execa } from 'execa';
import type { Workspace } from './Workspace.js';

export class GitService {
  constructor(readonly workspace: Workspace) {}

  async status(): Promise<string> {
    return this.runGit(['status', '--short']);
  }

  async diff(): Promise<string> {
    return this.runGit(['diff']);
  }

  async commit(message: string): Promise<string> {
    return this.runGit(['commit', '-m', message]);
  }

  private async runGit(args: string[]): Promise<string> {
    try {
      const result = await execa('git', args, { cwd: this.workspace.root, reject: false });
      return [result.stdout, result.stderr].filter(Boolean).join('\n');
    } catch (error) {
      return String(error);
    }
  }
}
