import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { PermissionLevel } from '../permission/PermissionPolicy.js';
import type { ToolDefinition } from '../tools/Tool.js';
import { jsonSchemaToZod } from '../tools/custom/jsonSchemaToZod.js';
import type { Workspace } from '../workspace/Workspace.js';
import { PluginManager } from './PluginManager.js';
import { resolvePluginPath, type PluginManifest } from './PluginManifest.js';

export class PluginToolLoader {
  constructor(
    readonly workspace: Workspace,
    readonly manager = new PluginManager(workspace),
  ) {}

  async load(): Promise<ToolDefinition[]> {
    const plugins = await this.manager.loadEnabled();
    const tools: ToolDefinition[] = [];
    for (const plugin of plugins) {
      for (const config of plugin.tools) {
        if (config.type === 'local') tools.push(await this.localTool(plugin, config));
      }
    }
    return tools;
  }

  private async localTool(plugin: PluginManifest, config: Record<string, unknown>): Promise<ToolDefinition> {
    const modulePath = resolvePluginPath(plugin, String(config.module ?? ''));
    const exportName = String(config.export ?? 'default');
    const handler = await loadHandler(modulePath, exportName);
    return {
      name: String(config.name),
      description: String(config.description ?? ''),
      inputSchema: jsonSchemaToZod(config.inputSchema),
      permission: (config.permission ?? 'ask') as PermissionLevel,
      readOnly: Boolean(config.readOnly),
      timeoutMs: typeof config.timeoutMs === 'number' ? config.timeoutMs : undefined,
      async execute(input, ctx) {
        return normalizePluginToolResult(await handler(input, ctx));
      },
    };
  }
}

type PluginHandler = (input: unknown, ctx: unknown) => Promise<unknown> | unknown;

async function loadHandler(modulePath: string, exportName: string): Promise<PluginHandler> {
  const namespace = await importPluginModule(modulePath);
  const exported = exportName === 'default' ? namespace.default : namespace[exportName];
  const candidate = typeof exported === 'object' && exported && 'execute' in exported ? exported.execute : exported;
  if (typeof candidate !== 'function') {
    throw new Error(`Plugin tool module must export a function or execute(): ${modulePath}`);
  }
  return candidate as PluginHandler;
}

async function importPluginModule(modulePath: string): Promise<Record<string, any>> {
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
    const dataUrl = `data:text/javascript;base64,${Buffer.from(`${transpiled}\n//# sourceURL=vibe-plugin-tool-${hash}.mjs`).toString('base64')}`;
    return import(dataUrl) as Promise<Record<string, any>>;
  }
  return import(pathToFileURL(modulePath).href) as Promise<Record<string, any>>;
}

function normalizePluginToolResult(output: unknown): { isError?: boolean; content: string; data?: unknown; metadata?: Record<string, unknown> } {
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
