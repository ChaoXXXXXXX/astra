import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { Compactor } from '../src/context/Compactor.js';
import { ContextBudget } from '../src/context/ContextBudget.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import { estimateTokens, type ContextSection } from '../src/context/ContextUsage.js';
import { FileSummarizer } from '../src/context/FileSummarizer.js';
import { RelevanceRanker } from '../src/context/RelevanceRanker.js';
import { SymbolIndexer } from '../src/context/SymbolIndexer.js';
import { TokenBudget } from '../src/context/TokenBudget.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempNodeAuthProject() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-context-'));
  await mkdir(path.join(workspace, 'src/auth'), { recursive: true });
  await mkdir(path.join(workspace, 'docs'), { recursive: true });
  await writeFile(
    path.join(workspace, 'package.json'),
    JSON.stringify({ packageManager: 'pnpm@11.7.0', scripts: { test: 'vitest run' } }),
  );
  await writeFile(
    path.join(workspace, 'src/auth/AuthService.ts'),
    [
      'export class AuthService {',
      '  login(username?: string) {',
      '    return username?.trim() ?? "";',
      '  }',
      '}',
      'export function normalizeUser(value: string) {',
      '  return value.trim().toLowerCase();',
      '}',
      '',
    ].join('\n'),
  );
  await writeFile(
    path.join(workspace, 'src/auth/AuthController.ts'),
    'export const loginController = () => new AuthService();\n',
  );
  await writeFile(
    path.join(workspace, 'src/auth/AuthService.test.ts'),
    'import { AuthService } from "./AuthService";\ntest("login trims", () => {});\n',
  );
  await writeFile(path.join(workspace, 'docs/auth.md'), '# Auth login docs\n');
  return workspace;
}

function createSection(input: Omit<ContextSection, 'tokens'>): ContextSection {
  return { ...input, tokens: estimateTokens(input.content) };
}

describe('stage 5 context engine', () => {
  test('SymbolIndexer extracts names, kinds, files, and line numbers', async () => {
    const workspaceRoot = await tempNodeAuthProject();
    const content = await readFile(path.join(workspaceRoot, 'src/auth/AuthService.ts'), 'utf8');
    const symbols = new SymbolIndexer().indexFile('src/auth/AuthService.ts', content);

    expect(symbols).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'class', name: 'AuthService', file: 'src/auth/AuthService.ts', line: 1 }),
        expect.objectContaining({ kind: 'method', name: 'login', file: 'src/auth/AuthService.ts', line: 2 }),
        expect.objectContaining({ kind: 'function', name: 'normalizeUser', file: 'src/auth/AuthService.ts', line: 6 }),
      ]),
    );
  });

  test('FileSummarizer caches summaries and refreshes when the file hash changes', async () => {
    const workspaceRoot = await tempNodeAuthProject();
    const summarizer = new FileSummarizer(new Workspace(workspaceRoot));

    const first = await summarizer.summarizeFile('src/auth/AuthService.ts');
    const second = await summarizer.summarizeFile('src/auth/AuthService.ts');

    expect(first.cacheHit).toBe(false);
    expect(second.cacheHit).toBe(true);
    expect(second.summary).toContain('AuthService');
    expect(second.symbols.map((symbol) => symbol.name)).toContain('login');

    await writeFile(
      path.join(workspaceRoot, 'src/auth/AuthService.ts'),
      'export function logout() { return true; }\n',
    );
    const refreshed = await summarizer.summarizeFile('src/auth/AuthService.ts');
    const cacheRaw = await readFile(path.join(workspaceRoot, '.vibe/cache/file-summaries.jsonl'), 'utf8');

    expect(refreshed.cacheHit).toBe(false);
    expect(refreshed.symbols.map((symbol) => symbol.name)).toContain('logout');
    expect(cacheRaw).toContain('src/auth/AuthService.ts');
  });

  test('RelevanceRanker combines task keywords, grep hits, recent files, and test/source pairing', () => {
    const files = [
      'docs/auth.md',
      'src/auth/AuthService.test.ts',
      'src/auth/AuthService.ts',
      'src/auth/AuthController.ts',
      'src/billing/BillingService.ts',
    ];
    const ranked = new RelevanceRanker().rank(files, {
      task: 'fix auth login service',
      grepHits: new Map([
        ['src/auth/AuthService.ts', 3],
        ['src/auth/AuthService.test.ts', 1],
      ]),
      recentFiles: ['src/auth/AuthController.ts'],
      inspectedFiles: ['src/auth/AuthService.ts'],
    });

    expect(ranked.slice(0, 3)).toEqual([
      'src/auth/AuthService.ts',
      'src/auth/AuthService.test.ts',
      'src/auth/AuthController.ts',
    ]);
  });

  test('ContextBuilder produces repo map, ranked summaries, symbols, and compact summary under budget pressure', async () => {
    const workspaceRoot = await tempNodeAuthProject();
    const context = await new ContextBuilder(new Workspace(workspaceRoot)).build({
      task: 'fix auth login service',
      mode: 'plan',
      tokenBudget: 80,
      recentToolResults: [
        { tool: 'grep', content: 'src/auth/AuthService.ts:2 login\n'.repeat(50) },
        { tool: 'read_file', content: 'AuthService.ts full content\n'.repeat(50) },
      ],
    });

    expect(context.repoMap).toContain('Project type: Node');
    expect(context.repoMap).toContain('Package manager: pnpm');
    expect(context.repoMap).toContain('Main paths:');
    expect(context.repoMap).toContain('src/auth');
    expect(context.repoMap).toContain('Related tests:');
    expect(context.repoMap).toContain('src/auth/AuthService.ts -> src/auth/AuthService.test.ts');
    expect(context.summaries.map((summary) => summary.file)).toContain('src/auth/AuthService.ts');
    expect(context.symbols.map((symbol) => symbol.name)).toEqual(expect.arrayContaining(['AuthService', 'login']));
    expect(context.compactSummary).toContain('## Compact Summary');
    expect(context.compactSummary).toContain('Recent Tool Results');
    expect(context.buildReport.selectedFiles[0]).toEqual(
      expect.objectContaining({
        path: 'src/auth/AuthService.ts',
        reasons: expect.arrayContaining(['ranked for task relevance']),
      }),
    );
    expect(context.buildReport.packageManager).toBe('pnpm');
    expect(context.buildReport.testCommand).toBe('pnpm test');
    expect(context.buildReport.memorySources).toEqual(
      expect.objectContaining({ projectMemory: false, learnedMemoryCount: 0 }),
    );
    expect(context.buildReport.compactSummary).toEqual(
      expect.objectContaining({ created: true, reason: 'recent tool results provided' }),
    );
    expect(context.buildReport.usage.estimatedTokensBefore).toBeGreaterThan(0);
    expect(context.buildReport.usage.estimatedTokensAfter).toBeGreaterThan(0);
    expect(context.buildReport.usage.compactThresholdTokens).toBeGreaterThan(0);
    expect(context.buildReport.usage.categories.some((category) => category.category === 'file_summary')).toBe(true);
    expect(context.buildReport.usage.sections.some((section) => section.decision === 'compacted' || section.decision === 'dropped')).toBe(true);
  });

  test('TokenBudget selects highest-priority entries and Compactor keeps recent tool result summaries bounded', () => {
    const selected = new TokenBudget(10).selectWithinBudget(
      [
        { id: 'important', text: 'auth login', priority: 10 },
        { id: 'large', text: 'x'.repeat(200), priority: 9 },
        { id: 'small', text: 'tiny', priority: 1 },
      ],
      (item) => item.text,
    );
    const compacted = new Compactor().compactToolResults(
      [
        { tool: 'grep', content: 'first result\n'.repeat(200) },
        { tool: 'run_tests', content: 'Error: expected 42\n    at test.js:4:9\n'.repeat(50) },
      ],
      240,
    );

    expect(selected.map((item) => item.id)).toEqual(['important', 'small']);
    expect(compacted).toContain('grep');
    expect(compacted).toContain('run_tests');
    expect(compacted).toContain('expected 42');
    expect(compacted.length).toBeLessThanOrEqual(320);
  });

  test('ContextBudget compacts optional sections before dropping low-priority sections', () => {
    const sections = [
      createSection({
        id: 'repo',
        category: 'repo_map',
        title: 'Repo',
        content: 'Project type: Node\nImportant files:\n- src/auth/AuthService.ts',
        priority: 100,
        required: true,
      }),
      createSection({
        id: 'tool',
        category: 'recent_tool_result',
        title: 'Tool',
        content: 'Error: expected 42\nsrc/auth/AuthService.ts:4:9\n'.repeat(200),
        priority: 20,
      }),
      createSection({
        id: 'skill',
        category: 'skill',
        title: 'Skill',
        content: 'Inspect failures before editing.\n'.repeat(200),
        priority: 10,
      }),
    ];

    const result = new ContextBudget({ tokenBudget: 120, compactWhenOverPercent: 50 }).apply(sections);

    expect(result.usage.compacted).toBe(true);
    expect(result.usage.compactThresholdTokens).toBe(60);
    expect(result.decisions.find((decision) => decision.id === 'repo')?.decision).toBe('retained');
    expect(result.decisions.some((decision) => decision.decision === 'compacted')).toBe(true);
    expect(result.usage.estimatedTokensAfter).toBeLessThanOrEqual(result.usage.compactThresholdTokens);
  });

  test('Compactor preserves command failures, workspace file paths, and output tail', () => {
    const output = [
      'pnpm test',
      'Exit code: 1',
      'src/auth/AuthService.ts:4:9 expected 42',
      'noise '.repeat(200),
      'Final line with useful tail',
    ].join('\n');

    const compacted = new Compactor().compactTextBlock(output, {
      maxChars: 220,
      preservePatterns: [/Exit code: \d+/, /src\/[^:\n]+:\d+:\d+/, /expected/],
    });

    expect(compacted).toContain('Exit code: 1');
    expect(compacted).toContain('src/auth/AuthService.ts:4:9');
    expect(compacted).toContain('Final line with useful tail');
    expect(compacted.length).toBeLessThanOrEqual(260);
  });

  test('Workspace exposes additional directories with stable path prefixes', async () => {
    const workspaceRoot = await tempNodeAuthProject();
    const extraRoot = await mkdtemp(path.join(tmpdir(), 'vibe-extra-'));
    await mkdir(path.join(extraRoot, 'lib'), { recursive: true });
    await writeFile(path.join(extraRoot, 'lib/shared.ts'), 'export const shared = true;\n');
    const workspace = new Workspace(workspaceRoot, undefined, [extraRoot]);
    const prefix = path.basename(extraRoot);

    expect(await workspace.listFiles()).toContain(`${prefix}/lib/shared.ts`);
    expect(await workspace.readText(`${prefix}/lib/shared.ts`)).toContain('shared');
    expect(await workspace.listFileMentions()).toEqual(expect.arrayContaining([`${prefix}/`, `${prefix}/lib/`, `${prefix}/lib/shared.ts`]));
  });
});
