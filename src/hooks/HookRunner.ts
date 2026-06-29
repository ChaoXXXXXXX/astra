import { readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ProcessRunner } from '../workspace/ProcessRunner.js';
import { Workspace } from '../workspace/Workspace.js';
import type { HookConfig, HookDefinition } from './Hook.js';
import type { HookEvent, HookResult } from './HookEvents.js';

export class HookRunner {
  constructor(
    readonly workspaceRoot: string,
    readonly configFile = '.vibe/hooks.yaml',
  ) {}

  async run(event: HookEvent, payload: Record<string, unknown>): Promise<HookResult> {
    const config = await this.loadConfig();
    const hooks = config.hooks[event] ?? [];
    let matched = false;
    for (const hook of hooks) {
      if (!matchesHook(hook, payload)) continue;
      matched = true;
      const result = await this.runHook(hook, event, payload);
      if (result.decision !== 'allow') return { ...result, matched: true };
    }
    return { decision: 'allow', matched };
  }

  private async runHook(hook: HookDefinition, event: HookEvent, payload: Record<string, unknown>): Promise<HookResult> {
    if (hook.type === 'inline') {
      return {
        decision: hook.decision ?? 'allow',
        message: hook.message,
        toolInput: hook.toolInput,
        context: hook.context,
      };
    }
    if (!hook.command) return { decision: 'allow' };
    const result = await new ProcessRunner(new Workspace(this.workspaceRoot)).run(hook.command, 30, {}, {
      input: JSON.stringify({ event, ...payload }),
    });
    if (result.stdout.trim()) {
      try {
        return JSON.parse(result.stdout) as HookResult;
      } catch {
        return { decision: result.exitCode === 0 ? 'allow' : 'deny', message: result.stdout || result.stderr };
      }
    }
    return { decision: result.exitCode === 0 ? 'allow' : 'deny', message: result.stderr };
  }

  private async loadConfig(): Promise<HookConfig> {
    const file = path.join(this.workspaceRoot, this.configFile);
    const raw = await readFile(file, 'utf8').catch(() => 'hooks: {}');
    const parsed = this.configFile.endsWith('.json') ? (JSON.parse(raw) as HookConfig) : (YAML.parse(raw) as HookConfig);
    return { hooks: parsed?.hooks ?? {} };
  }
}

function matchesHook(hook: HookDefinition, payload: Record<string, unknown>): boolean {
  if (!hook.matcher) return true;
  const pattern = new RegExp(`^(${hook.matcher})$`);
  return [payload.tool, payload.file, payload.command].filter((value) => value !== undefined).some((value) => pattern.test(String(value)));
}
