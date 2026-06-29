import { CommandClassifier } from '../permission/CommandClassifier.js';
import { ProcessRunner } from '../workspace/ProcessRunner.js';
import type { Workspace } from '../workspace/Workspace.js';

export class DynamicContext {
  constructor(readonly workspace: Workspace) {}

  async expand(markdown: string): Promise<string> {
    const matches = [...markdown.matchAll(/!`([^`]+)`/g)];
    let result = markdown;
    for (const match of matches) {
      const command = match[1];
      if (new CommandClassifier().classify(command).decision === 'deny') {
        result = result.replace(match[0], `[dynamic command denied: ${command}]`);
        continue;
      }
      const output = await new ProcessRunner(this.workspace).run(command, 30);
      result = result.replace(match[0], output.stdout || output.stderr);
    }
    return result;
  }
}
