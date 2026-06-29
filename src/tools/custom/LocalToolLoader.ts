import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';
import type { PermissionLevel } from '../../permission/PermissionPolicy.js';
import type { Workspace } from '../../workspace/Workspace.js';
import type { ToolDefinition } from '../Tool.js';
import { jsonSchemaToZod } from './jsonSchemaToZod.js';

export class LocalToolLoader {
  constructor(readonly workspace: Workspace) {}

  async load(): Promise<ToolDefinition[]> {
    const file = path.join(this.workspace.root, '.vibe/tools.yaml');
    const raw = await readFile(file, 'utf8').catch(() => '');
    if (!raw) return [];
    const parsed = YAML.parse(raw) as { tools?: unknown[] } | undefined;
    const tools = Array.isArray(parsed?.tools) ? parsed.tools : [];
    const definitions: ToolDefinition[] = [];
    for (const tool of tools) {
      if (!isRecord(tool) || tool.type !== 'local') continue;
      definitions.push(await this.toTool(tool));
    }
    return definitions;
  }

  private async toTool(config: Record<string, unknown>): Promise<ToolDefinition> {
    const modulePath = String(config.module ?? '');
    const exportName = String(config.export ?? 'default');
    const resolvedModulePath = await this.workspace.pathGuard.assertReadable(modulePath);
    const handler = await loadHandler(resolvedModulePath, exportName);
    const inputSchema = jsonSchemaToZod(config.inputSchema);
    return {
      name: String(config.name),
      description: String(config.description ?? ''),
      inputSchema,
      permission: (config.permission ?? 'ask') as PermissionLevel,
      readOnly: Boolean(config.readOnly),
      timeoutMs: typeof config.timeoutMs === 'number' ? config.timeoutMs : undefined,
      async execute(input, ctx) {
        const output = await handler(input, ctx);
        return normalizeLocalToolResult(output);
      },
    };
  }
}

type LocalHandler = (input: unknown, ctx: unknown) => Promise<unknown> | unknown;

async function loadHandler(modulePath: string, exportName: string): Promise<LocalHandler> {
  const namespace = await importLocalModule(modulePath);
  const exported = exportName === 'default' ? namespace.default : namespace[exportName];
  const candidate = typeof exported === 'object' && exported && 'execute' in exported ? exported.execute : exported;
  if (typeof candidate !== 'function') {
    throw new Error(`Local tool module must export a function or execute(): ${modulePath}`);
  }
  return candidate as LocalHandler;
}

async function importLocalModule(modulePath: string): Promise<Record<string, any>> {
  if (modulePath.endsWith('.ts') || modulePath.endsWith('.tsx')) {
    const source = await readFile(modulePath, 'utf8');
    const ts = await import('typescript');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: modulePath,
    }).outputText;
    const hash = createHash('sha256').update(modulePath).update(source).digest('hex').slice(0, 16);
    const dataUrl = `data:text/javascript;base64,${Buffer.from(`${transpiled}\n//# sourceURL=vibe-local-tool-${hash}.mjs`).toString('base64')}`;
    return import(dataUrl) as Promise<Record<string, any>>;
  }
  return import(pathToFileURL(modulePath).href) as Promise<Record<string, any>>;
}

function normalizeLocalToolResult(output: unknown): { isError?: boolean; content: string; data?: unknown; metadata?: Record<string, unknown> } {
  if (typeof output === 'string') return { content: output };
  if (isRecord(output) && 'content' in output) {
    return {
      isError: typeof output.isError === 'boolean' ? output.isError : undefined,
      content: String(output.content ?? ''),
      data: output.data,
      metadata: isRecord(output.metadata) ? output.metadata : undefined,
    };
  }
  return { content: JSON.stringify(output) };
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
