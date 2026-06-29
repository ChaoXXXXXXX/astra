import type { SymbolRecord } from './SymbolIndexer.js';

export interface RelevanceRankInput {
  task: string;
  grepHits?: Map<string, number> | Record<string, number>;
  recentFiles?: string[];
  inspectedFiles?: string[];
  symbols?: SymbolRecord[];
}

interface ScoredFile {
  file: string;
  index: number;
  score: number;
}

export class RelevanceRanker {
  rank(files: string[], taskOrInput: string | RelevanceRankInput): string[] {
    const input = typeof taskOrInput === 'string' ? { task: taskOrInput } : taskOrInput;
    const tokens = tokenize(input.task);
    const recentFiles = new Set(input.recentFiles ?? []);
    const inspectedFiles = new Set(input.inspectedFiles ?? []);
    const symbolIndex = symbolsByFile(input.symbols ?? []);
    const fileSet = new Set(files);

    return files
      .map<ScoredFile>((file, index) => ({
        file,
        index,
        score: scoreFile(file, {
          tokens,
          grepHits: input.grepHits,
          recentFiles,
          inspectedFiles,
          symbols: symbolIndex.get(file) ?? [],
          hasRelatedTest: hasRelatedTest(file, fileSet),
          relatedSource: relatedSource(file, fileSet),
        }),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((item) => item.file);
  }
}

function scoreFile(
  file: string,
  input: {
    tokens: string[];
    grepHits?: Map<string, number> | Record<string, number>;
    recentFiles: Set<string>;
    inspectedFiles: Set<string>;
    symbols: SymbolRecord[];
    hasRelatedTest: boolean;
    relatedSource?: string;
  },
): number {
  const lower = file.toLowerCase();
  const basename = lower.split('/').at(-1) ?? lower;
  let score = 0;

  for (const token of input.tokens) {
    if (lower.includes(token)) score += 3;
    if (basename.includes(token)) score += 2;
  }

  score += grepHitCount(input.grepHits, file) * 8;
  if (input.inspectedFiles.has(file)) score += 12;
  if (input.recentFiles.has(file)) score += 5;
  if (input.hasRelatedTest) score += 2;

  if (input.relatedSource) {
    const relatedGrep = grepHitCount(input.grepHits, input.relatedSource);
    if (relatedGrep > 0 || input.inspectedFiles.has(input.relatedSource)) score += 8;
  }

  for (const symbol of input.symbols) {
    const symbolTokens = tokenize(symbol.name);
    if (symbolTokens.some((token) => input.tokens.includes(token))) score += 4;
  }

  return score;
}

function tokenize(value: string): string[] {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function grepHitCount(grepHits: Map<string, number> | Record<string, number> | undefined, file: string): number {
  if (!grepHits) return 0;
  return grepHits instanceof Map ? (grepHits.get(file) ?? 0) : (grepHits[file] ?? 0);
}

function symbolsByFile(symbols: SymbolRecord[]): Map<string, SymbolRecord[]> {
  const output = new Map<string, SymbolRecord[]>();
  for (const symbol of symbols) {
    output.set(symbol.file, [...(output.get(symbol.file) ?? []), symbol]);
  }
  return output;
}

function hasRelatedTest(file: string, fileSet: Set<string>): boolean {
  if (isTestFile(file)) return false;
  const extension = file.match(/\.[^.]+$/)?.[0] ?? '';
  const stem = extension ? file.slice(0, -extension.length) : file;
  return fileSet.has(`${stem}.test${extension}`) || fileSet.has(`${stem}.spec${extension}`);
}

function relatedSource(file: string, fileSet: Set<string>): string | undefined {
  if (!isTestFile(file)) return undefined;
  const source = file.replace(/\.(test|spec)(\.[^.]+)$/, '$2');
  return fileSet.has(source) ? source : undefined;
}

function isTestFile(file: string): boolean {
  return /\.(test|spec)\.[^.]+$/.test(file);
}
