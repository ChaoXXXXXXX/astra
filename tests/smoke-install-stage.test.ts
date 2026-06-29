import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../src/model/ModelAdapter.js';
import {
  formatSmokeResult,
  resolveOpenAICompatSmokeConfig,
  runToolCallingSmoke,
} from '../src/smoke/OpenAICompatSmoke.js';
import { validatePackageInstallMetadata } from '../src/smoke/PackageInstallCheck.js';

async function tempSmokeWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-smoke-'));
  await writeFile(path.join(workspace, 'auth.ts'), 'export function login(username: string) { return username.trim(); }\n');
  return workspace;
}

describe('stage 11 smoke and install experience', () => {
  test('resolveOpenAICompatSmokeConfig reports missing API keys without leaking configured secrets', () => {
    const missing = resolveOpenAICompatSmokeConfig({
      env: {},
      providerPrefix: 'DEEPSEEK',
      defaultModel: 'deepseek-v4-pro',
      defaultBaseUrl: 'https://api.deepseek.com',
    });
    const present = resolveOpenAICompatSmokeConfig({
      env: { DEEPSEEK_API_KEY: 'sk-sensitive-value' },
      providerPrefix: 'DEEPSEEK',
      defaultModel: 'deepseek-v4-pro',
      defaultBaseUrl: 'https://api.deepseek.com',
    });

    expect(missing.ok).toBe(false);
    if (missing.ok) throw new Error('expected missing config to fail');
    expect(missing.message).toContain('DEEPSEEK_API_KEY is not set');
    expect(present.ok).toBe(true);
    expect(JSON.stringify(present)).not.toContain('sk-sensitive-value');
  });

  test('runToolCallingSmoke completes a tool-calling loop through the real grep tool', async () => {
    const workspaceRoot = await tempSmokeWorkspace();
    const result = await runToolCallingSmoke({
      workspaceRoot,
      model: new ToolCallingSmokeModel(),
    });
    const output = formatSmokeResult(result);

    expect(result.ok).toBe(true);
    expect(result.toolCall?.name).toBe('grep');
    expect(result.toolResultPreview).toContain('auth.ts');
    expect(output).toContain('streaming tool-calling smoke test passed');
  });

  test('runToolCallingSmoke returns a bounded diagnostic when the model does not call a tool', async () => {
    const workspaceRoot = await tempSmokeWorkspace();
    const result = await runToolCallingSmoke({
      workspaceRoot,
      model: new TextOnlySmokeModel('x'.repeat(2000)),
    });
    const output = formatSmokeResult(result);

    expect(result.ok).toBe(false);
    expect(result.error).toContain('did not return a tool_call');
    expect(output.length).toBeLessThan(900);
  });

  test('validatePackageInstallMetadata checks the built CLI bin and smoke script contract', async () => {
    const pkg = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as unknown;
    const result = validatePackageInstallMetadata(pkg);
    const scripts = (pkg as { scripts?: Record<string, string> }).scripts ?? {};

    expect(result.ok).toBe(true);
    expect(scripts['smoke:deepseek-agent']).toBe('tsx scripts/deepseek-agent-smoke.ts');
    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'bin', status: 'ok' }),
        expect.objectContaining({ id: 'build-script', status: 'ok' }),
        expect.objectContaining({ id: 'smoke-script', status: 'ok' }),
        expect.objectContaining({ id: 'node-engine', status: 'ok' }),
      ]),
    );
  });
});

class ToolCallingSmokeModel implements ModelAdapter {
  name = 'tool-calling-smoke-model';

  async *streamChat(input: ModelRequest): AsyncIterable<ModelEvent> {
    expect(input.tools.map((tool) => tool.name)).toContain('grep');
    yield {
      type: 'tool_call',
      id: 'tool_1',
      name: 'grep',
      input: { pattern: 'login', pathGlob: '**/*.ts' },
    };
    yield { type: 'message_stop', stopReason: 'tool_use' };
  }
}

class TextOnlySmokeModel implements ModelAdapter {
  name = 'text-only-smoke-model';

  constructor(private readonly text: string) {}

  async *streamChat(): AsyncIterable<ModelEvent> {
    yield { type: 'text_delta', text: this.text };
    yield { type: 'message_stop', stopReason: 'end_turn' };
  }
}
