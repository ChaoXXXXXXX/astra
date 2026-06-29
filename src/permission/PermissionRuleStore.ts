import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalRule } from './ApprovalStore.js';

export class PermissionRuleStore {
  readonly file: string;

  constructor(readonly workspaceRoot: string) {
    this.file = path.join(workspaceRoot, '.vibe/permissions.json');
  }

  async list(): Promise<ApprovalRule[]> {
    const raw = await readFile(this.file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '[]';
      throw error;
    });
    const parsed = JSON.parse(raw) as ApprovalRule[];
    return Array.isArray(parsed) ? parsed : [];
  }

  async add(rule: ApprovalRule): Promise<ApprovalRule[]> {
    const rules = await this.list();
    const next = [...rules, { ...rule, pattern: rule.pattern || '*' }];
    await this.write(next);
    return next;
  }

  async clear(): Promise<void> {
    await this.write([]);
  }

  private async write(rules: ApprovalRule[]): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(rules, null, 2));
  }
}
