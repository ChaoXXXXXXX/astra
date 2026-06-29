import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { EvalRunner } from '../src/evals/EvalRunner.js';
import { OpenApiToolImporter } from '../src/tools/custom/OpenApiToolImporter.js';
import { loadCustomTools } from '../src/tools/custom/index.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { ToolRegistry } from '../src/tools/ToolRegistry.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace(prefix: string): Promise<string> {
  return mkdtemp(path.join(tmpdir(), prefix));
}

describe('final acceptance gaps', () => {
  test('loads and executes a project local TypeScript/ESM tool through the common registry', async () => {
    const root = await tempWorkspace('vibe-local-tool-');
    await mkdir(path.join(root, '.vibe/tools/local'), { recursive: true });
    await writeFile(
      path.join(root, '.vibe/tools.yaml'),
      `
tools:
  - type: local
    name: uppercase_local
    description: Uppercase text in-process.
    module: .vibe/tools/local/uppercase.ts
    export: default
    permission: auto
    readOnly: true
    inputSchema:
      type: object
      properties:
        text:
          type: string
      required: [text]
`,
    );
    await writeFile(
      path.join(root, '.vibe/tools/local/uppercase.ts'),
      `
export default async function uppercase(input: { text: string }, ctx: any) {
  return {
    content: input.text.toUpperCase() + ':' + ctx.workspace.relative(ctx.workspace.root)
  };
}
`,
    );

    const workspace = new Workspace(root);
    const registry = new ToolRegistry();
    await loadCustomTools(workspace, registry);

    expect(registry.has('uppercase_local')).toBe(true);
    const result = await new ToolExecutor(registry).execute('uppercase_local', { text: 'vibe' }, { workspace });

    expect(result.isError).toBeFalsy();
    expect(result.content).toBe('VIBE:');
  });

  test('imports OpenAPI operations into runnable HTTP tools with path parameters', async () => {
    const root = await tempWorkspace('vibe-openapi-');
    await mkdir(path.join(root, '.vibe'), { recursive: true });
    const specFile = path.join(root, 'openapi.yaml');
    await writeFile(
      specFile,
      `
openapi: 3.0.0
servers:
  - url: https://api.example.test/v1
paths:
  /users/{id}:
    get:
      operationId: getUser
      summary: Get user
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
`,
    );

    const imported = await new OpenApiToolImporter(new Workspace(root)).importToHttpToolsConfig(specFile);
    const config = JSON.parse(await readFile(path.join(root, '.vibe/tools/http-tools.json'), 'utf8')) as any;

    expect(imported.count).toBe(1);
    expect(config.baseUrl).toBe('https://api.example.test/v1');
    expect(config.tools[0]).toEqual(
      expect.objectContaining({
        name: 'getUser',
        method: 'GET',
        path: '/users/{id}',
        readOnly: true,
        permission: 'auto',
      }),
    );
    expect(config.tools[0].inputSchema.required).toEqual(['id']);
  });

  test('eval runner executes a yaml batch and records verification status', async () => {
    const root = await tempWorkspace('vibe-evals-');
    const repo = path.join(root, 'demo');
    await mkdir(repo, { recursive: true });
    await writeFile(path.join(repo, 'package.json'), '{"scripts":{"test":"node -e \\"process.exit(0)\\""}}\n');
    await mkdir(path.join(root, 'evals'), { recursive: true });
    await writeFile(
      path.join(root, 'evals/tasks.yaml'),
      `
tasks:
  - id: smoke
    repo: demo
    prompt: Inspect this repo.
    verify: pnpm test
`,
    );

    const runner = new EvalRunner(root);
    const tasks = await runner.load('evals/tasks.yaml');
    const report = await runner.runAll(tasks);

    expect(report.total).toBe(1);
    expect(report.passed).toBe(1);
    expect(report.failed).toBe(0);
    expect(report.results[0]).toEqual(
      expect.objectContaining({
        id: 'smoke',
        status: 'passed',
        verifyCommand: 'pnpm test',
      }),
    );
    expect(report.results[0].traceFile).toContain('.vibe/sessions/');
  });
});
