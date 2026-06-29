export type ContextCategory =
  | 'repo_map'
  | 'file_summary'
  | 'symbol'
  | 'memory'
  | 'skill'
  | 'hook_context'
  | 'recent_tool_result'
  | 'compact_summary';

export interface ContextSection {
  id: string;
  category: ContextCategory;
  title: string;
  content: string;
  priority: number;
  required?: boolean;
  source?: string;
  tokens: number;
}

export interface ContextSectionDecision {
  id: string;
  category: ContextCategory;
  title: string;
  source?: string;
  originalTokens: number;
  finalTokens: number;
  decision: 'retained' | 'compacted' | 'dropped';
  reason: string;
}

export interface ContextCategoryUsage {
  category: ContextCategory;
  tokensBefore: number;
  tokensAfter: number;
  retained: number;
  compacted: number;
  dropped: number;
}

export interface ContextUsageReport {
  tokenBudget: number;
  compactThresholdPercent: number;
  compactThresholdTokens: number;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  percentageOfBudget: number;
  compacted: boolean;
  tokensSaved: number;
  categories: ContextCategoryUsage[];
  sections: ContextSectionDecision[];
}

export function estimateTokens(text: string): number {
  const normalized = text.trim();
  if (!normalized) return 0;
  return Math.max(1, Math.ceil(normalized.length / 4));
}

export function createContextUsageReport(input: {
  tokenBudget: number;
  compactThresholdPercent: number;
  compactThresholdTokens: number;
  sectionsBefore: ContextSection[];
  decisions: ContextSectionDecision[];
}): ContextUsageReport {
  const estimatedTokensBefore = sum(input.sectionsBefore.map((section) => section.tokens));
  const estimatedTokensAfter = sum(input.decisions.map((decision) => decision.finalTokens));
  const tokensSaved = Math.max(0, estimatedTokensBefore - estimatedTokensAfter);
  return {
    tokenBudget: input.tokenBudget,
    compactThresholdPercent: input.compactThresholdPercent,
    compactThresholdTokens: input.compactThresholdTokens,
    estimatedTokensBefore,
    estimatedTokensAfter,
    percentageOfBudget: input.tokenBudget > 0 ? Math.round((estimatedTokensAfter / input.tokenBudget) * 100) : 0,
    compacted: tokensSaved > 0 || input.decisions.some((decision) => decision.decision !== 'retained'),
    tokensSaved,
    categories: buildCategoryUsage(input.sectionsBefore, input.decisions),
    sections: input.decisions,
  };
}

export function emptyContextUsageReport(tokenBudget = 120000, compactThresholdPercent = 75): ContextUsageReport {
  const compactThresholdTokens = Math.floor((tokenBudget * compactThresholdPercent) / 100);
  return createContextUsageReport({
    tokenBudget,
    compactThresholdPercent,
    compactThresholdTokens,
    sectionsBefore: [],
    decisions: [],
  });
}

function buildCategoryUsage(sectionsBefore: ContextSection[], decisions: ContextSectionDecision[]): ContextCategoryUsage[] {
  const categories = new Map<ContextCategory, ContextCategoryUsage>();
  for (const section of sectionsBefore) {
    const usage = ensureCategory(categories, section.category);
    usage.tokensBefore += section.tokens;
  }
  for (const decision of decisions) {
    const usage = ensureCategory(categories, decision.category);
    usage.tokensAfter += decision.finalTokens;
    usage[decision.decision] += 1;
  }
  return [...categories.values()].sort((a, b) => a.category.localeCompare(b.category));
}

function ensureCategory(categories: Map<ContextCategory, ContextCategoryUsage>, category: ContextCategory): ContextCategoryUsage {
  const existing = categories.get(category);
  if (existing) return existing;
  const fresh: ContextCategoryUsage = { category, tokensBefore: 0, tokensAfter: 0, retained: 0, compacted: 0, dropped: 0 };
  categories.set(category, fresh);
  return fresh;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
