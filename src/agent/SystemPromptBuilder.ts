import type { AgentContext } from '../context/ContextBuilder.js';
import { defaultPromptConfig, estimatePromptTokens, type PromptBuildResult, type PromptConfig } from '../prompt/PromptProfile.js';
import { SkillInjector } from '../skills/SkillInjector.js';

export class SystemPromptBuilder {
  build(context: AgentContext): string {
    return this.buildWithReport(context).prompt;
  }

  buildWithReport(context: AgentContext, config: PromptConfig = defaultPromptConfig): PromptBuildResult {
    const sections = [
      section(
        'identity',
        [
          'You are Astra, a local CLI coding agent runtime.',
          'Always identify the product and assistant as Astra. Treat older internal project names as implementation details, not user-facing identity.',
          'Default user-facing replies should be plain, natural Chinese when the user writes Chinese: no Markdown headings, no bold markers, no emoji, and no product-manual tone unless explicitly requested.',
          'Keep user-facing replies concise, direct, and action-oriented.',
          'Never claim completion unless verification passed or you explicitly state it was not run.',
          'Use tools for repository inspection and file changes; do not invent file contents.',
        ].join('\n'),
      ),
      section('repository_context', ['## Repository Context', context.repoMap].join('\n')),
      section(
        'relevant_file_summaries',
        ['## Relevant File Summaries', ...(context.summaries.length ? context.summaries.map((summary) => `- ${summary.summary}`) : ['- none'])].join(
          '\n',
        ),
      ),
      section('relevant_symbols', ['## Relevant Symbols', ...formatSymbols(context)].join('\n')),
      section('memory', ['## Memory', ...formatMemory(context)].join('\n')),
      section('active_skills', ['## Active Skills', formatSkills(context)].join('\n')),
      ...(context.hookContext ? [section('hook_context', ['## Hook Context', context.hookContext].join('\n'))] : []),
      ...(context.compactSummary ? [section('compact_summary', context.compactSummary)] : []),
      ...(config.appendSystemPrompt ? [section('append_system_prompt', config.appendSystemPrompt)] : []),
    ];
    const prompt = sections.map((item) => item.content).join('\n\n');
    return {
      prompt,
      report: {
        profile: config.profile,
        version: config.version,
        estimatedTokens: estimatePromptTokens(prompt),
        sections: sections.map((item) => ({ name: item.name, estimatedTokens: estimatePromptTokens(item.content) })),
      },
    };
  }
}

function section(name: string, content: string): { name: string; content: string } {
  return { name, content };
}

function formatSymbols(context: AgentContext): string[] {
  const symbols = context.symbols.slice(0, 40);
  if (!symbols.length) return ['- none'];
  return symbols.map((symbol) => `- ${symbol.kind} ${symbol.name} (${symbol.file}:${symbol.line})`);
}

function formatMemory(context: AgentContext): string[] {
  const projectMemory = context.memory.projectMemory.trim();
  const learnedMemory = context.memory.learnedMemory.slice(-20);
  return [
    '### Project Memory',
    projectMemory || 'none',
    '',
    '### Learned Memory',
    ...(learnedMemory.length ? learnedMemory.map((entry) => `- ${entry.content}`) : ['- none']),
  ];
}

function formatSkills(context: AgentContext): string {
  const injected = new SkillInjector().inject(context.skills, { maxCharsPerSkill: 3000 });
  return injected || 'none';
}
