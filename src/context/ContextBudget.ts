import {
  createContextUsageReport,
  estimateTokens,
  type ContextSection,
  type ContextSectionDecision,
  type ContextUsageReport,
} from './ContextUsage.js';

export interface ContextBudgetOptions {
  tokenBudget: number;
  compactWhenOverPercent: number;
}

export interface ContextBudgetResult {
  sections: ContextSection[];
  decisions: ContextSectionDecision[];
  usage: ContextUsageReport;
}

export class ContextBudget {
  constructor(readonly options: ContextBudgetOptions) {}

  apply(sections: ContextSection[]): ContextBudgetResult {
    const tokenBudget = Math.max(1, this.options.tokenBudget);
    const compactThresholdPercent = clampPercent(this.options.compactWhenOverPercent);
    const compactThresholdTokens = Math.max(1, Math.floor((tokenBudget * compactThresholdPercent) / 100));
    const working = sections.map((section) => ({ ...section }));
    const decisions = new Map<string, ContextSectionDecision>();
    const before = totalTokens(working);

    if (before > compactThresholdTokens) {
      for (const section of compactOrder(working)) {
        if (totalTokens(working) <= compactThresholdTokens) break;
        if (section.required && section.category !== 'repo_map' && section.category !== 'compact_summary') continue;
        const compacted = compactSection(section, compactTargetTokens(section, compactThresholdTokens));
        if (compacted.tokens >= section.tokens) continue;
        Object.assign(section, compacted);
        decisions.set(section.id, {
          id: section.id,
          category: section.category,
          title: section.title,
          source: section.source,
          originalTokens: sections.find((candidate) => candidate.id === section.id)?.tokens ?? section.tokens,
          finalTokens: section.tokens,
          decision: 'compacted',
          reason: `${section.category} compacted under context budget pressure`,
        });
      }

      for (const section of dropOrder(working)) {
        if (totalTokens(working) <= compactThresholdTokens) break;
        if (section.required) continue;
        section.content = '';
        section.tokens = 0;
        decisions.set(section.id, {
          id: section.id,
          category: section.category,
          title: section.title,
          source: section.source,
          originalTokens: sections.find((candidate) => candidate.id === section.id)?.tokens ?? 0,
          finalTokens: 0,
          decision: 'dropped',
          reason: `${section.category} dropped after compaction could not meet the context budget`,
        });
      }
    }

    for (const section of working) {
      if (decisions.has(section.id)) continue;
      decisions.set(section.id, {
        id: section.id,
        category: section.category,
        title: section.title,
        source: section.source,
        originalTokens: sections.find((candidate) => candidate.id === section.id)?.tokens ?? section.tokens,
        finalTokens: section.tokens,
        decision: 'retained',
        reason: section.required ? 'required context section' : 'within context budget',
      });
    }

    const orderedDecisions = sections.map((section) => decisions.get(section.id)!);
    const retainedSections = working.filter((section) => section.tokens > 0);
    return {
      sections: retainedSections,
      decisions: orderedDecisions,
      usage: createContextUsageReport({
        tokenBudget,
        compactThresholdPercent,
        compactThresholdTokens,
        sectionsBefore: sections,
        decisions: orderedDecisions,
      }),
    };
  }
}

function compactOrder(sections: ContextSection[]): ContextSection[] {
  return [...sections]
    .filter((section) => !section.required)
    .sort((a, b) => compactRank(a) - compactRank(b) || b.tokens - a.tokens || a.priority - b.priority);
}

function dropOrder(sections: ContextSection[]): ContextSection[] {
  return [...sections].filter((section) => !section.required).sort((a, b) => a.priority - b.priority || b.tokens - a.tokens);
}

function compactRank(section: ContextSection): number {
  const ranks: Record<ContextSection['category'], number> = {
    recent_tool_result: 0,
    skill: 1,
    memory: 2,
    hook_context: 3,
    compact_summary: 4,
    symbol: 5,
    file_summary: 6,
    repo_map: 7,
  };
  return ranks[section.category];
}

function compactTargetTokens(section: ContextSection, threshold: number): number {
  const categoryCaps: Record<ContextSection['category'], number> = {
    recent_tool_result: 18,
    skill: 16,
    memory: 20,
    hook_context: 20,
    compact_summary: 24,
    symbol: 10,
    file_summary: 18,
    repo_map: Math.max(24, Math.floor(threshold * 0.3)),
  };
  return Math.max(4, Math.min(categoryCaps[section.category], Math.floor(threshold / 2)));
}

function compactSection(section: ContextSection, targetTokens: number): ContextSection {
  const maxChars = Math.max(16, targetTokens * 4);
  const compacted = compactText(section.content, maxChars);
  return { ...section, content: compacted, tokens: estimateTokens(compacted) };
}

function compactText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+\n/g, '\n').trim();
  if (normalized.length <= maxChars) return normalized;
  const lines = normalized.split('\n').filter(Boolean);
  const head = lines.slice(0, 2).join('\n');
  const tail = lines.slice(-2).join('\n');
  const joined = [head, '... compacted for context budget ...', tail].filter(Boolean).join('\n');
  if (joined.length <= maxChars) return joined;
  const headSize = Math.max(8, Math.floor(maxChars * 0.55));
  const tailSize = Math.max(8, maxChars - headSize - 18);
  return `${normalized.slice(0, headSize).trimEnd()}\n... compacted ...\n${normalized.slice(-tailSize).trimStart()}`;
}

function totalTokens(sections: ContextSection[]): number {
  return sections.reduce((total, section) => total + section.tokens, 0);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 75;
  return Math.min(100, Math.max(1, Math.floor(value)));
}
