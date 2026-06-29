import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Workspace } from '../workspace/Workspace.js';
import { readPluginManifest, type PluginManifest } from './PluginManifest.js';

export interface PluginListEntry {
  name: string;
  version?: string;
  enabled: boolean;
  root: string;
  description?: string;
  error?: string;
}

export class PluginManager {
  readonly pluginsDir: string;

  constructor(readonly workspace: Workspace) {
    this.pluginsDir = path.join(workspace.root, '.vibe/plugins');
  }

  async installLocal(sourcePath: string): Promise<PluginManifest> {
    const sourceRoot = path.resolve(sourcePath);
    const manifest = await readPluginManifest(sourceRoot);
    const targetRoot = this.pluginRoot(manifest.name);
    await mkdir(this.pluginsDir, { recursive: true });
    await rm(targetRoot, { recursive: true, force: true });
    await cp(sourceRoot, targetRoot, { recursive: true });
    return readPluginManifest(targetRoot);
  }

  async list(): Promise<PluginListEntry[]> {
    await mkdir(this.pluginsDir, { recursive: true });
    const entries = await readdir(this.pluginsDir, { withFileTypes: true }).catch(() => []);
    const plugins = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async (entry): Promise<PluginListEntry> => {
          const root = path.join(this.pluginsDir, entry.name);
          try {
            const manifest = await readPluginManifest(root);
            return {
              name: manifest.name,
              version: manifest.version,
              enabled: manifest.enabled,
              root,
              description: manifest.description,
            };
          } catch (error) {
            return {
              name: entry.name,
              enabled: false,
              root,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }),
    );
    return plugins.sort((a, b) => a.name.localeCompare(b.name));
  }

  async loadEnabled(): Promise<PluginManifest[]> {
    const entries = await this.list();
    const manifests: PluginManifest[] = [];
    for (const entry of entries) {
      if (!entry.enabled || entry.error) continue;
      manifests.push(await readPluginManifest(entry.root));
    }
    return manifests;
  }

  enable(name: string): Promise<void> {
    return this.setEnabled(name, true);
  }

  disable(name: string): Promise<void> {
    return this.setEnabled(name, false);
  }

  pluginRoot(name: string): string {
    if (name.includes('/') || name.includes('\\') || name.includes('..')) throw new Error(`Invalid plugin name: ${name}`);
    return path.join(this.pluginsDir, name);
  }

  private async setEnabled(name: string, enabled: boolean): Promise<void> {
    const file = path.join(this.pluginRoot(name), 'plugin.json');
    const raw = await readFile(file, 'utf8');
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    manifest.enabled = enabled;
    await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }
}
