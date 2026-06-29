import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { PermissionLevel } from '../../permission/PermissionPolicy.js';
import type { Workspace } from '../../workspace/Workspace.js';
import type { ToolDefinition } from '../Tool.js';
import { jsonSchemaToZod } from './jsonSchemaToZod.js';

export class HttpToolLoader {
  constructor(readonly workspace: Workspace) {}

  async load(): Promise<ToolDefinition[]> {
    const file = path.join(this.workspace.root, '.vibe/tools/http-tools.json');
    const raw = await readFile(file, 'utf8').catch(() => '');
    if (!raw) return [];
    const config = JSON.parse(raw) as any;
    return (config.tools ?? []).map((tool: any): ToolDefinition => {
      const inputSchema = jsonSchemaToZod(tool.inputSchema);
      return {
        name: tool.name,
        description: tool.description ?? '',
        inputSchema,
        permission: (tool.permission ?? 'ask') as PermissionLevel,
        readOnly: Boolean(tool.readOnly),
        async execute(input, ctx) {
          const method = String(tool.method ?? 'POST').toUpperCase();
          const rendered = renderUrl(config.baseUrl, tool.path, input);
          const body = method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(input);
          const response = await fetch(rendered, {
            method,
            headers: renderHeaders(config.headers ?? {}, body !== undefined),
            body,
            signal: ctx.signal,
          });
          const text = await response.text();
          return { isError: !response.ok, content: text };
        },
      };
    });
  }
}

function renderHeaders(headers: Record<string, string>, hasBody: boolean): Record<string, string> {
  const rendered = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key, value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, env) => process.env[env] ?? '')]),
  );
  if (hasBody && !hasHeader(rendered, 'content-type')) rendered['content-type'] = 'application/json';
  return rendered;
}

function renderUrl(baseUrl: string, route: string, input: unknown): string {
  const consumed = new Set<string>();
  const renderedPath = route.replace(/\{([A-Za-z0-9_.-]+)\}|\{\{([A-Za-z0-9_.-]+)\}\}/g, (_, braceKey, mustacheKey) => {
    const key = String(braceKey ?? mustacheKey);
    consumed.add(key);
    return encodeURIComponent(String(readInput(input, key) ?? ''));
  });
  const url = new URL(`${String(baseUrl ?? '').replace(/\/$/, '')}${renderedPath}`);
  if (isRecord(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (consumed.has(key) || value === undefined || value === null || typeof value === 'object') continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function readInput(input: unknown, key: string): unknown {
  return isRecord(input) ? input[key] : undefined;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
