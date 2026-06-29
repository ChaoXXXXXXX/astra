import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const PluginManifestSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  enabled: z.boolean().default(true),
  description: z.string().default(''),
  tools: z.array(z.record(z.string(), z.unknown())).default([]),
  skills: z.array(z.string()).default([]),
  hooks: z.array(z.string()).default([]),
  mcpServers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});

export interface PluginManifest {
  root: string;
  name: string;
  version: string;
  enabled: boolean;
  description: string;
  tools: Array<Record<string, unknown>>;
  skills: string[];
  hooks: string[];
  mcpServers: Record<string, Record<string, unknown>>;
}

export async function readPluginManifest(pluginRoot: string): Promise<PluginManifest> {
  const file = path.join(pluginRoot, 'plugin.json');
  const raw = await readFile(file, 'utf8');
  const parsed = PluginManifestSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`Invalid plugin manifest ${file}: ${parsed.error.message}`);
  }
  if (parsed.data.name.includes('/') || parsed.data.name.includes('\\') || parsed.data.name.includes('..')) {
    throw new Error(`Invalid plugin name: ${parsed.data.name}`);
  }
  return { root: pluginRoot, ...parsed.data };
}

export function resolvePluginPath(plugin: Pick<PluginManifest, 'root' | 'name'>, relativePath: string): string {
  if (!relativePath || relativePath.includes('\0')) throw new Error(`Invalid plugin path for ${plugin.name}`);
  const root = path.resolve(plugin.root);
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Plugin path escapes ${plugin.name}: ${relativePath}`);
  }
  return resolved;
}
