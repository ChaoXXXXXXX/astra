import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { VibeError } from '../../utils/errors.js';

export interface AddMcpServerInput {
  name: string;
  command: string;
  args?: string[];
  env?: string[];
  permission?: string;
  readOnly?: boolean;
  enabled?: boolean;
  toolPrefix?: string;
  force?: boolean;
}

interface ProjectMcpConfig {
  servers: Record<string, Record<string, unknown>>;
}

const validMcpPermissions = new Set(['auto', 'ask', 'dangerous', 'deny']);

export async function initProjectMcpConfig(workspaceRoot: string): Promise<{ path: string; created: boolean }> {
  const vibeDir = path.join(workspaceRoot, '.vibe');
  const file = path.join(vibeDir, 'mcp.json');
  await mkdir(vibeDir, { recursive: true });
  try {
    await writeFile(file, `${JSON.stringify({ servers: {} }, null, 2)}\n`, { flag: 'wx' });
    return { path: file, created: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { path: file, created: false };
    throw error;
  }
}

export async function addProjectMcpServer(workspaceRoot: string, input: AddMcpServerInput): Promise<{ path: string; name: string }> {
  const initialized = await initProjectMcpConfig(workspaceRoot);
  const config = await readProjectMcpConfig(initialized.path);
  const name = normalizeMcpServerName(input.name);
  if (config.servers[name] && !input.force) throw new VibeError(`MCP server already exists: ${name}`);
  const permission = input.permission ?? 'ask';
  if (!validMcpPermissions.has(permission)) throw new VibeError('MCP permission must be one of: auto, ask, dangerous, deny');
  config.servers[name] = {
    enabled: input.enabled ?? true,
    command: input.command,
    args: input.args ?? [],
    env: parseEnvPairs(input.env ?? []),
    permission,
    readOnly: Boolean(input.readOnly),
    ...(input.toolPrefix ? { toolPrefix: input.toolPrefix } : {}),
  };
  await writeFile(initialized.path, `${JSON.stringify(config, null, 2)}\n`);
  return { path: initialized.path, name };
}

function normalizeMcpServerName(value: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(normalized)) throw new VibeError('MCP server name may only contain letters, digits, underscores, and hyphens.');
  return normalized;
}

async function readProjectMcpConfig(file: string): Promise<ProjectMcpConfig> {
  const raw = await readFile(file, 'utf8');
  const parsed = JSON.parse(raw || '{"servers":{}}') as Partial<ProjectMcpConfig>;
  return { servers: parsed.servers ?? {} };
}

function parseEnvPairs(pairs: string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const pair of pairs) {
    const separator = pair.indexOf('=');
    if (separator <= 0) throw new VibeError(`Invalid env pair: ${pair}. Use KEY=VALUE.`);
    env[pair.slice(0, separator)] = pair.slice(separator + 1);
  }
  return env;
}
