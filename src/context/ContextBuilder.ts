import type { SessionMode } from '../session/Session.js';
import { TestCommandDetector } from '../workspace/TestCommandDetector.js';
import type { Workspace } from '../workspace/Workspace.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { VibeConfig } from '../config/ConfigSchema.js';
import type { HookRunner } from '../hooks/HookRunner.js';
import { MemoryManager, type MemoryContext } from '../memory/MemoryManager.js';
import type { Skill } from '../skills/Skill.js';
import { SkillLoader } from '../skills/SkillLoader.js';
import { Compactor } from './Compactor.js';
import { ContextBudget } from './ContextBudget.js';
import { createContextBuildReport, type ContextBuildReport } from './ContextBuildReport.js';
import { estimateTokens, type ContextSection, type ContextUsageReport } from './ContextUsage.js';
import { FileSummarizer, type FileSummary } from './FileSummarizer.js';
import { RepoMap, type RelatedTestPair } from './RepoMap.js';
import { RepoScanner } from './RepoScanner.js';
import { RelevanceRanker } from './RelevanceRanker.js';
import type { SymbolRecord } from './SymbolIndexer.js';
import { TokenBudget } from './TokenBudget.js';

export interface AgentContext {
  task: string;
  mode: SessionMode;
  files: string[];
  repoMap: string;
  summaries: FileSummary[];
  symbols: SymbolRecord[];
  memory: MemoryContext;
  skills: Skill[];
  hookContext?: string;
  compactSummary?: string;
  buildReport: ContextBuildReport;
}

export interface ContextBuilderInput {
  task: string;
  mode: SessionMode;
  tokenBudget?: number;
  recentToolResults?: Array<{ tool: string; content: string }>;
}

export interface ContextBuilderOptions {
  userSkillsDir?: string;
  maxSkills?: number;
  hookRunner?: HookRunner;
  contextConfig?: Pick<VibeConfig['context'], 'tokenBudget' | 'compactWhenOverPercent'>;
}

export class ContextBuilder {
  constructor(
    readonly workspace: Workspace,
    readonly options: ContextBuilderOptions = {},
  ) {}

  async build(input: ContextBuilderInput): Promise<AgentContext> {
    const tokenBudget = this.contextTokenBudget(input);
    const files = await new RepoScanner(this.workspace).scan();
    const grepHits = extractGrepHits(input.recentToolResults ?? []);
    const rankedFiles = new RelevanceRanker().rank(files, {
      task: input.task,
      grepHits,
      recentFiles: [...grepHits.keys()],
    });
    const summaries = await this.summarizeRankedFiles(rankedFiles, tokenBudget);
    const symbols = summaries.flatMap((summary) => summary.symbols);
    const rerankedFiles = new RelevanceRanker().rank(rankedFiles, {
      task: input.task,
      grepHits,
      recentFiles: [...grepHits.keys()],
      symbols,
    });
    const detected = await new TestCommandDetector(this.workspace).detect();
    const packageManager = await this.detectPackageManager(files);
    const relatedTests = findRelatedTests(rerankedFiles);
    const memory = await new MemoryManager(this.workspace.root).loadContext();
    const skills = await this.matchSkills(input.task, rerankedFiles, symbols);
    const hookContext = await this.loadHookContext(input, rerankedFiles);
    const repoMap = new RepoMap().render({
      files: rerankedFiles,
      detected,
      packageManager,
      mainPaths: findMainPaths(rerankedFiles),
      relatedTests,
    });
    const compactSummary = await this.buildCompactSummary(input, summaries, rerankedFiles, tokenBudget);
    const budgeted = this.applyBudget({
      input,
      repoMap,
      summaries,
      symbols,
      memory,
      skills,
      hookContext,
      compactSummary,
      tokenBudget,
    });
    const buildReport = createContextBuildReport({
      files: rerankedFiles,
      packageManager,
      testCommand: detected?.command,
      skills: budgeted.skills,
      memory: budgeted.memory,
      compactSummary: budgeted.compactSummary,
      hadRecentToolResults: Boolean(input.recentToolResults?.length),
      usage: budgeted.usage,
    });
    return {
      task: input.task,
      mode: input.mode,
      files: rerankedFiles,
      repoMap: budgeted.repoMap,
      summaries: budgeted.summaries,
      symbols: budgeted.symbols,
      memory: budgeted.memory,
      skills: budgeted.skills,
      hookContext: budgeted.hookContext,
      compactSummary: budgeted.compactSummary,
      buildReport,
    };
  }

  shouldCompact(text: string, budget = 120000): boolean {
    return text.length / 4 > budget * 0.75;
  }

  private async summarizeRankedFiles(files: string[], tokenBudget?: number): Promise<FileSummary[]> {
    const summarizer = new FileSummarizer(this.workspace);
    const candidates = files.filter(isSummarizable).slice(0, 30);
    const summaries = await Promise.all(candidates.map((file) => summarizer.summarizeFile(file).catch(() => undefined)));
    const present = summaries.filter((summary): summary is FileSummary => Boolean(summary));

    if (!tokenBudget) return present.slice(0, 12);

    const budget = new TokenBudget(Math.max(24, Math.floor(tokenBudget * 0.6)));
    return budget.selectWithinBudget(
      present.map((summary, index) => ({ ...summary, priority: present.length - index })),
      (summary) => `${summary.summary}\n${summary.symbols.map((symbol) => symbol.signature).join('\n')}`,
    );
  }

  private async buildCompactSummary(
    input: ContextBuilderInput,
    summaries: FileSummary[],
    files: string[],
    tokenBudget: number,
  ): Promise<string | undefined> {
    const compactInput = {
      userGoal: input.task,
      filesInspected: summaries.map((summary) => summary.file),
      decisions: [`Mode: ${input.mode}`],
      currentChanges: files.slice(0, 8),
      recentToolResults: input.recentToolResults,
    };
    const raw = JSON.stringify(compactInput);
    if (!input.recentToolResults?.length && !this.shouldCompact(raw, tokenBudget)) return undefined;
    await this.options.hookRunner?.run('PreCompact', { task: input.task, compactInput, cwd: this.workspace.root });
    const compactSummary = new Compactor().compact(compactInput);
    await this.options.hookRunner?.run('PostCompact', { task: input.task, compactSummary, cwd: this.workspace.root });
    return compactSummary;
  }

  private applyBudget(input: {
    input: ContextBuilderInput;
    repoMap: string;
    summaries: FileSummary[];
    symbols: SymbolRecord[];
    memory: MemoryContext;
    skills: Skill[];
    hookContext?: string;
    compactSummary?: string;
    tokenBudget: number;
  }): {
    repoMap: string;
    summaries: FileSummary[];
    symbols: SymbolRecord[];
    memory: MemoryContext;
    skills: Skill[];
    hookContext?: string;
    compactSummary?: string;
    usage: ContextUsageReport;
  } {
    const sections = this.contextSections(input);
    const result = new ContextBudget({
      tokenBudget: input.tokenBudget,
      compactWhenOverPercent: this.options.contextConfig?.compactWhenOverPercent ?? 75,
    }).apply(sections);
    const finalSections = new Map(result.sections.map((section) => [section.id, section]));
    const sectionContent = (id: string): string | undefined => finalSections.get(id)?.content;

    const summaries = input.summaries.flatMap((summary) => {
      const content = sectionContent(fileSummaryId(summary.file));
      if (content === undefined) return [];
      return [{ ...summary, summary: content }];
    });
    const symbols = input.symbols.filter((symbol) => finalSections.has(symbolId(symbol)));
    const projectMemory = sectionContent('memory:project') ?? '';
    const scopedMemory = sectionContent('memory:scoped') ?? '';
    const learnedMemory = input.memory.learnedMemory.flatMap((entry, index) => {
      const content = sectionContent(`memory:learned:${index}`);
      if (content === undefined) return [];
      return [{ ...entry, content }];
    });
    const skills = input.skills.flatMap((skill, index) => {
      const content = sectionContent(skillId(skill, index));
      if (content === undefined) return [];
      return [{ ...skill, body: content }];
    });

    return {
      repoMap: sectionContent('repo_map') ?? input.repoMap,
      summaries,
      symbols,
      memory: { projectMemory, scopedMemory, learnedMemory },
      skills,
      hookContext: input.hookContext ? sectionContent('hook_context') : undefined,
      compactSummary: input.compactSummary ? sectionContent('compact_summary') : undefined,
      usage: result.usage,
    };
  }

  private contextSections(input: {
    input: ContextBuilderInput;
    repoMap: string;
    summaries: FileSummary[];
    symbols: SymbolRecord[];
    memory: MemoryContext;
    skills: Skill[];
    hookContext?: string;
    compactSummary?: string;
  }): ContextSection[] {
    const sections: ContextSection[] = [
      createSection({
        id: 'repo_map',
        category: 'repo_map',
        title: 'Repository map',
        content: input.repoMap,
        priority: 1000,
        required: true,
      }),
      ...input.summaries.map((summary, index) =>
        createSection({
          id: fileSummaryId(summary.file),
          category: 'file_summary',
          title: summary.file,
          source: summary.file,
          content: summary.summary,
          priority: 900 - index,
          required: index < 2,
        }),
      ),
      ...input.symbols.slice(0, 80).map((symbol, index) =>
        createSection({
          id: symbolId(symbol),
          category: 'symbol',
          title: symbol.name,
          source: symbol.file,
          content: `${symbol.kind} ${symbol.name} (${symbol.file}:${symbol.line})`,
          priority: 700 - index,
          required: index < 8,
        }),
      ),
    ];

    if (input.memory.projectMemory.trim()) {
      sections.push(
        createSection({
          id: 'memory:project',
          category: 'memory',
          title: 'Project memory',
          content: input.memory.projectMemory,
          priority: 820,
        }),
      );
    }
    if (input.memory.scopedMemory.trim()) {
      sections.push(
        createSection({
          id: 'memory:scoped',
          category: 'memory',
          title: 'Scoped memory',
          content: input.memory.scopedMemory,
          priority: 815,
        }),
      );
    }
    input.memory.learnedMemory.forEach((entry, index) => {
      sections.push(
        createSection({
          id: `memory:learned:${index}`,
          category: 'memory',
          title: `Learned memory ${index + 1}`,
          content: entry.content,
          priority: 600 + index,
        }),
      );
    });
    input.skills.forEach((skill, index) => {
      sections.push(
        createSection({
          id: skillId(skill, index),
          category: 'skill',
          title: skill.name,
          source: skill.path,
          content: skill.body,
          priority: 760 - index,
        }),
      );
    });
    if (input.hookContext) {
      sections.push(
        createSection({
          id: 'hook_context',
          category: 'hook_context',
          title: 'Hook context',
          content: input.hookContext,
          priority: 780,
        }),
      );
    }
    input.input.recentToolResults?.forEach((result, index) => {
      sections.push(
        createSection({
          id: `recent_tool_result:${index}`,
          category: 'recent_tool_result',
          title: result.tool,
          content: result.content,
          priority: 500 - index,
        }),
      );
    });
    if (input.compactSummary) {
      sections.push(
        createSection({
          id: 'compact_summary',
          category: 'compact_summary',
          title: 'Compact summary',
          content: input.compactSummary,
          priority: 830,
          required: true,
        }),
      );
    }
    return sections;
  }

  private contextTokenBudget(input: ContextBuilderInput): number {
    return input.tokenBudget ?? this.options.contextConfig?.tokenBudget ?? 120000;
  }

  private async detectPackageManager(files: string[]): Promise<string | undefined> {
    if (files.includes('pnpm-lock.yaml')) return 'pnpm';
    if (files.includes('yarn.lock')) return 'yarn';
    if (files.includes('bun.lock') || files.includes('bun.lockb')) return 'bun';
    if (files.includes('package-lock.json')) return 'npm';

    const raw = await readFile(path.join(this.workspace.root, 'package.json'), 'utf8').catch(() => '');
    if (!raw) return undefined;
    const pkg = JSON.parse(raw) as { packageManager?: string };
    return pkg.packageManager?.split('@')[0] ?? 'npm';
  }

  private async matchSkills(task: string, files: string[], symbols: SymbolRecord[]): Promise<Skill[]> {
    const loader = new SkillLoader(this.workspace.root, this.options.userSkillsDir);
    const skills = await loader.loadAll();
    return loader.match(task, skills, {
      files,
      symbols: symbols.map((symbol) => symbol.name),
      maxSkills: this.options.maxSkills ?? 4,
    });
  }

  private async loadHookContext(input: ContextBuilderInput, files: string[]): Promise<string | undefined> {
    const result = await this.options.hookRunner?.run('UserPromptSubmit', {
      task: input.task,
      mode: input.mode,
      files: files.slice(0, 50),
      cwd: this.workspace.root,
    });
    if (result?.decision === 'append_context' && result.context) return result.context;
    return undefined;
  }
}

function createSection(input: Omit<ContextSection, 'tokens'>): ContextSection {
  return { ...input, tokens: estimateTokens(input.content) };
}

function fileSummaryId(file: string): string {
  return `file_summary:${file}`;
}

function symbolId(symbol: SymbolRecord): string {
  return `symbol:${symbol.file}:${symbol.line}:${symbol.kind}:${symbol.name}`;
}

function skillId(skill: Skill, index: number): string {
  return `skill:${index}:${skill.name}`;
}

function extractGrepHits(results: Array<{ tool: string; content: string }>): Map<string, number> {
  const hits = new Map<string, number>();
  for (const result of results) {
    if (result.tool !== 'grep') continue;
    for (const line of result.content.split('\n')) {
      const match = line.match(/^([^:\n]+):\d+(?::| )/);
      if (!match) continue;
      hits.set(match[1], (hits.get(match[1]) ?? 0) + 1);
    }
  }
  return hits;
}

function isSummarizable(file: string): boolean {
  return /\.(?:ts|tsx|js|jsx|mjs|cjs|java|py|go|rs|md|json|yaml|yml|toml|xml|properties|gradle)$/.test(file);
}

function findMainPaths(files: string[]): string[] {
  const paths = new Set<string>();
  for (const file of files) {
    if (!/^(src|app|lib|test|tests|docs)\//.test(file)) continue;
    const parts = file.split('/');
    paths.add(parts.length >= 3 ? `${parts[0]}/${parts[1]}` : parts[0]);
    if (paths.size >= 10) break;
  }
  return [...paths];
}

function findRelatedTests(files: string[]): RelatedTestPair[] {
  const fileSet = new Set(files);
  const pairs: RelatedTestPair[] = [];
  for (const file of files) {
    if (!/\.(test|spec)\.[^.]+$/.test(file)) continue;
    const source = file.replace(/\.(test|spec)(\.[^.]+)$/, '$2');
    if (fileSet.has(source)) pairs.push({ source, test: file });
  }
  return pairs;
}
