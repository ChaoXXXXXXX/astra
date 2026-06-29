import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ConfigError } from '../utils/errors.js';
import { ensureDir } from '../utils/fs.js';
import { ConfigSchema, type VibeConfig } from './ConfigSchema.js';
import { defaultConfig } from './defaults.js';

export class ConfigLoader {
  readonly configPath: string;

  constructor(readonly workspaceRoot: string) {
    this.configPath = path.join(workspaceRoot, '.vibe/config.yaml');
  }

  async load(): Promise<VibeConfig> {
    const raw = await readFile(this.configPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return YAML.stringify(defaultConfig);
      throw error;
    });
    const parsed = YAML.parse(raw) as unknown;
    const result = ConfigSchema.safeParse(parsed);
    if (!result.success) {
      throw new ConfigError('Invalid .vibe/config.yaml', result.error.flatten());
    }
    return result.data;
  }

  async write(config: VibeConfig): Promise<void> {
    await ensureDir(path.dirname(this.configPath));
    await writeFile(this.configPath, YAML.stringify(config), 'utf8');
  }

  async get(keyPath?: string): Promise<unknown> {
    const config = await this.load();
    if (!keyPath) return config;
    return readConfigPath(config, keyPath);
  }

  async set(keyPath: string, value: unknown): Promise<void> {
    const config = (await this.load()) as Record<string, any>;
    const parts = keyPath.split('.');
    let current = config;
    for (const part of parts.slice(0, -1)) {
      if (!Object.prototype.hasOwnProperty.call(current, part) || !isRecord(current[part])) {
        throw new ConfigError(`Unknown config key: ${keyPath}`);
      }
      current = current[part];
    }
    const leaf = parts.at(-1)!;
    if (!Object.prototype.hasOwnProperty.call(current, leaf)) {
      throw new ConfigError(`Unknown config key: ${keyPath}`);
    }
    current[leaf] = coerceConfigValue(value);
    await this.write(ConfigSchema.parse(config));
  }
}

function readConfigPath(config: VibeConfig, keyPath: string): unknown {
  let current: unknown = config;
  for (const part of keyPath.split('.')) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, part)) {
      throw new ConfigError(`Unknown config key: ${keyPath}`);
    }
    current = current[part];
  }
  return current;
}

function coerceConfigValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
