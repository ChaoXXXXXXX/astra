import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ConfigLoader } from '../config/ConfigLoader.js';
import type { PermissionLevel } from '../permission/PermissionPolicy.js';
import { PluginManager } from '../plugins/PluginManager.js';
import type { PluginManifest } from '../plugins/PluginManifest.js';
import type { SandboxConfig } from '../sandbox/SandboxConfig.js';
import type { Workspace } from '../workspace/Workspace.js';

const McpServerSchema = z.object({
  enabled: z.boolean().default(true),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  permission: z.enum(['auto', 'ask', 'dangerous', 'deny']).default('ask'),
  readOnly: z.boolean().default(false),
  toolPrefix: z.string().optional(),
});

const McpConfigSchema = z.object({
  servers: z.record(z.string(), McpServerSchema).default({}),
});

export interface McpServerConfig {
  name: string;
  enabled: boolean;
  command: string;
  args: string[];
  env: Record<string, string>;
  permission: PermissionLevel;
  readOnly: boolean;
  toolPrefix: string;
  cwd: string;
  workspaceRoot: string;
  sandbox?: SandboxConfig;
}

export async function loadProjectMcpServers(workspace: Workspace): Promise<McpServerConfig[]> {
  const file = path.join(workspace.root, '.vibe/mcp.json');
  const raw = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  if (!raw.trim()) return [];
  return parseMcpConfig(raw, { source: file, cwd: workspace.root, workspaceRoot: workspace.root });
}

export async function loadAllMcpServers(workspace: Workspace): Promise<McpServerConfig[]> {
  const sandbox = (await new ConfigLoader(workspace.root).load()).sandbox;
  const projectServers = (await loadProjectMcpServers(workspace)).map((server) => ({ ...server, sandbox }));
  const plugins = await new PluginManager(workspace).loadEnabled();
  return [...projectServers, ...plugins.flatMap((plugin) => mcpServersFromPlugin(plugin, workspace.root, sandbox))];
}

export function parseMcpConfig(raw: string, options: { source: string; cwd: string; workspaceRoot?: string; sandbox?: SandboxConfig }): McpServerConfig[] {
  const parsed = McpConfigSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`Invalid MCP config ${options.source}: ${parsed.error.message}`);
  }
  return normalizeServers(parsed.data.servers, options);
}

export function mcpServersFromPlugin(plugin: PluginManifest, workspaceRoot = plugin.root, sandbox?: SandboxConfig): McpServerConfig[] {
  const parsed = z.record(z.string(), McpServerSchema).safeParse(plugin.mcpServers);
  if (!parsed.success) {
    throw new Error(`Invalid plugin MCP servers ${plugin.name}: ${parsed.error.message}`);
  }
  return normalizeServers(parsed.data, { source: `${plugin.name}:mcpServers`, cwd: plugin.root, workspaceRoot, sandbox, resolveRelativeArgs: true });
}

function normalizeServers(
  servers: Record<string, z.infer<typeof McpServerSchema>>,
  options: { source: string; cwd: string; workspaceRoot?: string; sandbox?: SandboxConfig; resolveRelativeArgs?: boolean },
): McpServerConfig[] {
  return Object.entries(servers).map(([name, server]) => ({
    name,
    enabled: server.enabled,
    command: server.command,
    args: options.resolveRelativeArgs ? server.args.map((arg) => resolveMaybeRelativeArg(options.cwd, arg)) : server.args,
    env: expandEnvRecord(server.env),
    permission: server.permission,
    readOnly: server.readOnly,
    toolPrefix: server.toolPrefix ?? `mcp_${name}`,
    cwd: options.cwd,
    workspaceRoot: options.workspaceRoot ?? options.cwd,
    sandbox: options.sandbox,
  }));
}

function resolveMaybeRelativeArg(cwd: string, arg: string): string {
  if (path.isAbsolute(arg) || arg.startsWith('-')) return arg;
  if (!arg.includes('/') && !arg.includes('\\')) return arg;
  return path.resolve(cwd, arg);
}

function expandEnvRecord(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, env) => process.env[env] ?? '')]),
  );
}
