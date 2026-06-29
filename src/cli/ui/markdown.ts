export function renderMarkdown(markdown: string): string {
  return normalizeAssistantText(stripNoisyMarkdown(markdown));
}

export function mergeAssistantText(current: string, delta: string): string {
  return normalizeAssistantText(`${current}${delta}`);
}

export function normalizeAssistantText(text: string): string {
  let inFence = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return line.trimEnd();
      }
      return inFence ? line.replace(/\t/g, '    ').trimEnd() : normalizeAssistantLine(line);
    })
    .join('\n');
}

export class StreamingMarkdownRenderer {
  private pending = '';

  append(markdown: string): string {
    const combined = this.pending + markdown;
    const { ready, pending } = splitPendingDelimiter(combined);
    this.pending = pending;
    return renderMarkdown(ready);
  }

  flush(): string {
    const rendered = renderMarkdown(this.pending);
    this.pending = '';
    return rendered;
  }
}

function splitPendingDelimiter(markdown: string): { ready: string; pending: string } {
  if (!markdown) return { ready: '', pending: '' };
  const last = markdown.at(-1);
  const previous = markdown.at(-2);
  if ((last === '*' || last === '_') && previous !== last) {
    return { ready: markdown.slice(0, -1), pending: last };
  }
  return { ready: markdown, pending: '' };
}

function stripNoisyMarkdown(markdown: string): string {
  return markdown
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*\*\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/^\s*\p{Extended_Pictographic}\ufe0f?\s*/gmu, '')
    .replace(/\p{Extended_Pictographic}\ufe0f?/gu, '');
}

function normalizeAssistantLine(line: string): string {
  let next = glueKnownTerms(line);
  for (let i = 0; i < 6; i += 1) {
    const before = next;
    next = next
      .replace(/(\p{Script=Han})\s+(\p{Script=Han})/gu, '$1$2')
      .replace(/(\p{Script=Han})\s+([，。！？；：、])/gu, '$1$2')
      .replace(/([，。！？；：、（])\s+(\p{Script=Han})/gu, '$1$2')
      .replace(/\s+([，。！？；：、,.!?;:])/gu, '$1')
      .replace(/([([{])\s+/g, '$1')
      .replace(/\s+([)\]}])/g, '$1')
      .replace(/([A-Za-z0-9])\s+\.\s*([A-Za-z0-9])/g, '$1.$2');
    next = glueKnownTerms(next);
    if (next === before) break;
  }
  return next;
}

function glueKnownTerms(text: string): string {
  return knownTerms.reduce((current, term) => current.replace(spacedTermPattern(term), term), text);
}

const knownTerms = [
  'DeepSeek',
  'OpenAI',
  'TypeScript',
  'JavaScript',
  'Node.js',
  'VibeCoder',
  'Astra',
  'GitHub',
  'pnpm',
  'npm',
  'MCP',
  'CLI',
  'TUI',
  'API',
].sort((left, right) => right.length - left.length);

function spacedTermPattern(term: string): RegExp {
  const pattern = Array.from(term)
    .map((char) => {
      if (/\s/.test(char)) return '\\s+';
      return escapeRegExp(char);
    })
    .join('\\s*');
  return new RegExp(`\\b${pattern}\\b`, 'gi');
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
