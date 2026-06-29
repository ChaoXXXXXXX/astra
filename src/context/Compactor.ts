export class Compactor {
  compact(input: {
    userGoal: string;
    constraints?: string[];
    filesInspected?: string[];
    decisions?: string[];
    currentChanges?: string[];
    verification?: string[];
    recentToolResults?: Array<{ tool: string; content: string }>;
  }): string {
    return [
      '## Compact Summary',
      '',
      '### User Goal',
      input.userGoal,
      '',
      '### Constraints',
      ...(input.constraints ?? []).map((item) => `- ${item}`),
      '',
      '### Files Inspected',
      ...(input.filesInspected ?? []).map((item) => `- ${item}`),
      '',
      '### Decisions',
      ...(input.decisions ?? []).map((item) => `- ${item}`),
      '',
      '### Current Changes',
      ...(input.currentChanges ?? []).map((item) => `- ${item}`),
      '',
      '### Verification',
      ...(input.verification ?? []).map((item) => `- ${item}`),
      '',
      ...(input.recentToolResults?.length
        ? ['### Recent Tool Results', this.compactToolResults(input.recentToolResults)]
        : []),
    ].join('\n');
  }

  compactToolResults(results: Array<{ tool: string; content: string }>, maxChars = 1200): string {
    if (results.length === 0) return '';
    const perResultBudget = Math.max(48, Math.floor(maxChars / results.length) - 16);
    const sections = results.map((result) => {
      const content = this.compactTextBlock(result.content, {
        maxChars: perResultBudget,
        preservePatterns: [/Exit code: \d+/, /\b(?:Error|FAIL|Failed|expected|actual)\b/i, /(?:src|app|lib|test|tests)\/[^:\n]+:\d+(?::\d+)?/],
      });
      return `- ${result.tool}: ${content}`;
    });
    const compacted = sections.join('\n');
    return compacted.length <= maxChars ? compacted : compactText(compacted, maxChars);
  }

  compactTextBlock(input: string, options: { maxChars: number; preservePatterns?: RegExp[] }): string {
    const maxChars = Math.max(32, options.maxChars);
    const normalized = input.replace(/\s+\n/g, '\n').trim();
    if (normalized.length <= maxChars) return normalized;

    const lines = normalized.split('\n').map((line) => line.trimEnd()).filter(Boolean);
    const preserved = unique(
      lines
        .filter((line) => (options.preservePatterns ?? []).some((pattern) => pattern.test(line)))
        .map((line) => compactLine(line, 160)),
    ).slice(0, 6);
    const tail = lines.slice(-4).map((line) => compactLine(line, 120));
    const head = lines.slice(0, 2).map((line) => compactLine(line, 120));
    const sections = unique([...head, ...preserved, '... omitted ...', ...tail]);
    const candidate = sections.join('\n');
    if (candidate.length <= maxChars + 40) return candidate;

    const essential = unique([...preserved, '... omitted ...', ...tail.slice(-2)]).join('\n');
    if (essential.length <= maxChars + 40) return essential;
    return compactText(essential, maxChars + 40);
  }
}

function compactText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+\n/g, '\n').trim();
  if (normalized.length <= maxChars) return normalized;
  const headSize = Math.max(16, Math.floor(maxChars * 0.58));
  const tailSize = Math.max(16, maxChars - headSize - 18);
  return `${normalized.slice(0, headSize).trimEnd()}\n... omitted ...\n${normalized.slice(-tailSize).trimStart()}`;
}

function compactLine(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 18)).trimEnd()} ...`;
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    output.push(value);
  }
  return output;
}
