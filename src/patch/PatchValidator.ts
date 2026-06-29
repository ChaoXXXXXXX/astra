import type { Workspace } from '../workspace/Workspace.js';
import type { ParsedPatch } from './PatchParser.js';

export class PatchValidator {
  constructor(readonly workspace: Workspace) {}

  async validate(parsed: ParsedPatch): Promise<void> {
    for (const file of parsed.files) {
      await this.workspace.pathGuard.assertWritable(file);
    }
  }
}
