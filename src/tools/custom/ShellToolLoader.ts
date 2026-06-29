import { readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type { PermissionLevel } from '../../permission/PermissionPolicy.js';
import { ProcessRunner } from '../../workspace/ProcessRunner.js';
import type { Workspace } from '../../workspace/Workspace.js';
import type { ToolDefinition } from '../Tool.js';
import { jsonSchemaToZod } from './jsonSchemaToZod.js';

export class ShellToolLoader {
  constructor(readonly workspace: Workspace) {}

  async load(): Promise<ToolDefinition[]> {
    const file = path.join(this.workspace.root, '.vibe/tools.yaml');
    const raw = await readFile(file, 'utf8').catch(() => '');
    if (!raw) return [];
    const parsed = YAML.parse(raw) as any;
    return (parsed.tools ?? [])
      .filter((tool: any) => tool.type === 'shell')
      .map((tool: any) => this.toTool(tool));
  }

  private toTool(config: any): ToolDefinition {
    const inputSchema = jsonSchemaToZod(config.inputSchema);
    const workspace = this.workspace;
    return {
      name: config.name,
      description: config.description ?? '',
      inputSchema,
      permission: (config.permission ?? 'ask') as PermissionLevel,
      readOnly: Boolean(config.readOnly),
      sandboxable: true,
      async execute(input, ctx) {
        const renderedEnv = renderRecord(config.env ?? {}, input);
        const command = renderTemplate(config.command, input);
        const result = await new ProcessRunner(workspace).run(command, config.timeoutSeconds ?? 180, renderedEnv, { signal: ctx.signal });
        return {
          isError: result.exitCode !== 0 || result.aborted,
          content: [result.stdout, result.stderr].filter(Boolean).join('\n'),
          data: result,
        };
      },
    };
  }
}

function renderRecord(record: Record<string, string>, input: any): Record<string, string> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, renderTemplate(value, input)]));
}

function renderTemplate(template: string, input: any): string {
  return template.replace(/\{\{([A-Za-z0-9_.-]+)\}\}/g, (_, key) => String(input[key] ?? ''));
}
