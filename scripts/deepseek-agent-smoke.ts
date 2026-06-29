import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { constants } from 'node:fs';
import { execa } from 'execa';
import { resolveOpenAICompatSmokeConfig } from '../src/smoke/OpenAICompatSmoke.js';

const expectedMarker = 'DEEPSEEK_REVIEW_AGENT_OK';

const resolved = resolveOpenAICompatSmokeConfig({
  env: process.env,
  providerPrefix: 'DEEPSEEK',
  defaultModel: 'deepseek-v4-pro',
  defaultBaseUrl: 'https://api.deepseek.com',
});

if (!resolved.ok) {
  console.error(resolved.message);
  process.exit(2);
}

const cliPath = path.join(process.cwd(), 'dist/index.js');

try {
  await access(cliPath, constants.R_OK);
} catch {
  console.error('dist/index.js was not found. Run pnpm build before pnpm smoke:deepseek-agent.');
  process.exit(2);
}

const workspaceRoot = await mkdtemp(path.join(tmpdir(), 'vibe-deepseek-agent-smoke-'));
let keepWorkspace = true;

async function runCli(args: string[]) {
  return execa(process.execPath, [cliPath, ...args], {
    cwd: workspaceRoot,
    env: process.env,
    reject: true,
  });
}

try {
  await runCli(['init']);
  await runCli(['config', 'set', 'model.provider', 'openaiCompat']);
  await runCli(['config', 'set', 'model.name', resolved.config.model]);
  await runCli(['config', 'set', 'model.baseUrl', resolved.config.baseUrl]);

  const result = await runCli([
    '@ReviewAgent',
    `Reply with exactly ${expectedMarker}. Do not edit files.`,
  ]);
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (!output.includes(expectedMarker)) {
    console.error('DeepSeek @ReviewAgent smoke test failed: expected marker was not found.');
    console.error(bounded(output || '(empty output)'));
    console.error(`Workspace kept for inspection: ${workspaceRoot}`);
    process.exit(1);
  }

  keepWorkspace = false;
  console.log(
    [
      'DeepSeek @ReviewAgent smoke test passed.',
      `model: ${resolved.config.model}`,
      'agent: ReviewAgent',
      `marker: ${expectedMarker}`,
    ].join('\n'),
  );
} catch (error) {
  console.error('DeepSeek @ReviewAgent smoke test failed.');
  console.error(bounded(error instanceof Error ? error.message : String(error)));
  console.error(`Workspace kept for inspection: ${workspaceRoot}`);
  process.exit(1);
} finally {
  if (!keepWorkspace) await rm(workspaceRoot, { recursive: true, force: true });
}

function bounded(value: string, max = 1200): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.floor(max / 2))}\n... truncated ...\n${value.slice(-Math.floor(max / 2))}`;
}
