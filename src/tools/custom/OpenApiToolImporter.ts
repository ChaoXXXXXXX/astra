import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type { PermissionLevel } from '../../permission/PermissionPolicy.js';
import type { Workspace } from '../../workspace/Workspace.js';

export interface ImportedOpenApiOperation {
  name: string;
  method: string;
  path: string;
  description: string;
  inputSchema: JsonSchemaObject;
  permission: PermissionLevel;
  readOnly: boolean;
}

export interface OpenApiImportResult {
  count: number;
  file: string;
  baseUrl: string;
  tools: ImportedOpenApiOperation[];
}

interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required: string[];
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

export class OpenApiToolImporter {
  constructor(readonly workspace?: Workspace) {}

  importOperations(document: any): ImportedOpenApiOperation[] {
    const operations: ImportedOpenApiOperation[] = [];
    for (const [route, routeConfig] of Object.entries<any>(document.paths ?? {})) {
      const pathParameters = Array.isArray(routeConfig?.parameters) ? routeConfig.parameters : [];
      for (const [method, operation] of Object.entries<any>(routeConfig ?? {})) {
        if (!HTTP_METHODS.has(method.toLowerCase())) continue;
        const parameters = [...pathParameters, ...(Array.isArray(operation.parameters) ? operation.parameters : [])];
        const readOnly = isReadOnlyMethod(method);
        operations.push({
          name: sanitizeToolName(operation.operationId ?? `${method}_${route.replace(/\W+/g, '_')}`),
          method: method.toUpperCase(),
          path: route,
          description: operation.summary ?? operation.description ?? '',
          inputSchema: buildInputSchema(parameters, operation.requestBody),
          permission: readOnly ? 'auto' : 'ask',
          readOnly,
        });
      }
    }
    return operations;
  }

  async importToHttpToolsConfig(fileOrUrl: string): Promise<OpenApiImportResult> {
    if (!this.workspace) throw new Error('OpenAPI import requires a workspace');
    const document = await this.readDocument(fileOrUrl);
    const baseUrl = String(document.servers?.[0]?.url ?? '');
    const tools = this.importOperations(document);
    const target = path.join(this.workspace.root, '.vibe/tools/http-tools.json');
    const existing = await readExistingConfig(target);
    const next = {
      baseUrl: existing.baseUrl || baseUrl,
      headers: existing.headers ?? {},
      tools: mergeTools(existing.tools ?? [], tools),
    };
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    return { count: tools.length, file: target, baseUrl: next.baseUrl, tools };
  }

  private async readDocument(fileOrUrl: string): Promise<any> {
    const raw = await readRawSpec(fileOrUrl, this.workspace);
    return YAML.parse(raw);
  }
}

async function readRawSpec(fileOrUrl: string, workspace?: Workspace): Promise<string> {
  if (/^https?:\/\//i.test(fileOrUrl)) {
    const response = await fetch(fileOrUrl);
    if (!response.ok) throw new Error(`Failed to fetch OpenAPI spec: ${response.status} ${response.statusText}`);
    return response.text();
  }
  const absolute = workspace ? await workspace.pathGuard.assertReadable(fileOrUrl) : path.resolve(fileOrUrl);
  return readFile(absolute, 'utf8');
}

async function readExistingConfig(file: string): Promise<{ baseUrl?: string; headers?: Record<string, string>; tools?: any[] }> {
  const raw = await readFile(file, 'utf8').catch(() => '');
  return raw ? JSON.parse(raw) : {};
}

function mergeTools(existing: any[], imported: ImportedOpenApiOperation[]): any[] {
  const byName = new Map<string, any>();
  for (const tool of existing) byName.set(String(tool.name), tool);
  for (const tool of imported) byName.set(tool.name, tool);
  return [...byName.values()];
}

function buildInputSchema(parameters: any[], requestBody: any): JsonSchemaObject {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const parameter of parameters) {
    if (!parameter?.name) continue;
    properties[parameter.name] = normalizeSchema(parameter.schema);
    if (parameter.required) required.push(parameter.name);
  }
  const bodySchema = requestBody?.content?.['application/json']?.schema;
  if (bodySchema) {
    properties.body = normalizeSchema(bodySchema);
    if (requestBody.required) required.push('body');
  }
  return { type: 'object', properties, required };
}

function normalizeSchema(schema: any): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return { type: 'string' };
  if (schema.type) return schema;
  return { type: 'string', description: schema.description };
}

function sanitizeToolName(name: string): string {
  const sanitized = name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return sanitized || 'openapi_operation';
}

function isReadOnlyMethod(method: string): boolean {
  return ['get', 'head', 'options'].includes(method.toLowerCase());
}
