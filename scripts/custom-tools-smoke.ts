import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const cli = path.join(root, 'dist/index.js');
const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-custom-tools-smoke-'));

await mkdir(path.join(workspace, '.vibe/tools/local'), { recursive: true });
await writeFile(
  path.join(workspace, '.vibe/tools.yaml'),
  [
    'tools:',
    '  - type: local',
    '    name: uppercase_local',
    '    module: .vibe/tools/local/uppercase.ts',
    '    permission: auto',
    '    readOnly: true',
    '    inputSchema:',
    '      type: object',
    '      properties:',
    '        text:',
    '          type: string',
    '      required: [text]',
    '',
  ].join('\n'),
);
await writeFile(
  path.join(workspace, '.vibe/tools/local/uppercase.ts'),
  'export default async function run(input: { text: string }) { return { content: input.text.toUpperCase() }; }\n',
);

runCli(['tools', 'test', 'uppercase_local', JSON.stringify({ text: 'vibe' })], 'VIBE');

await writeFile(
  path.join(workspace, 'openapi.yaml'),
  [
    'openapi: 3.0.0',
    'servers:',
    '  - url: https://api.example.test',
    'paths:',
    '  /users/{id}:',
    '    get:',
    '      operationId: getUser',
    '      summary: Get user',
    '      parameters:',
    '        - name: id',
    '          in: path',
    '          required: true',
    '          schema:',
    '            type: string',
    '',
  ].join('\n'),
);
runCli(['tools', 'import-openapi', 'openapi.yaml']);
const config = JSON.parse(await readFile(path.join(workspace, '.vibe/tools/http-tools.json'), 'utf8')) as any;
if (config.tools?.[0]?.name !== 'getUser') {
  throw new Error('OpenAPI import did not create getUser');
}

console.log('Custom tools smoke passed');

function runCli(args: string[], expectedStdout?: string): void {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: workspace, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`CLI failed: node ${cli} ${args.join(' ')}\n${result.stderr || result.stdout}`);
  }
  if (expectedStdout !== undefined && result.stdout.trim() !== expectedStdout) {
    throw new Error(`Unexpected stdout: ${result.stdout.trim()}`);
  }
}
