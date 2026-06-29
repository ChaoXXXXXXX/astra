import type { Skill } from './Skill.js';

export interface SkillMatchContext {
  files?: string[];
  symbols?: string[];
  maxSkills?: number;
}

export class SkillMatcher {
  match(prompt: string, skills: Skill[], context: SkillMatchContext = {}): Skill[] {
    const promptTokens = tokenize(prompt);
    const slash = /^\/([A-Za-z0-9_-]+)/.exec(prompt.trim())?.[1];
    const contextTokens = tokenize([...(context.files ?? []), ...(context.symbols ?? [])].join(' '));
    const scored = skills
      .map((skill, index) => ({
        skill,
        index,
        score: scoreSkill(skill, {
          slash,
          promptTokens,
          contextTokens,
        }),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, context.maxSkills ?? 4);
    return scored.map((item) => item.skill);
  }
}

function scoreSkill(
  skill: Skill,
  input: {
    slash?: string;
    promptTokens: string[];
    contextTokens: string[];
  },
): number {
  const nameTokens = tokenize(skill.name);
  const descriptionTokens = tokenize(skill.description);
  let score = 0;

  if (input.slash === skill.name) score += 100;
  if (input.slash && nameTokens.includes(input.slash)) score += 40;
  if (nameTokens.some((token) => input.promptTokens.includes(token))) score += 24;

  const descriptionMatches = descriptionTokens.filter((token) => input.promptTokens.includes(token)).length;
  score += Math.min(descriptionMatches, 5) * 8;

  const contextMatches = [...nameTokens, ...descriptionTokens].filter((token) => input.contextTokens.includes(token)).length;
  score += Math.min(contextMatches, 5) * 5;

  return score;
}

function tokenize(value: string): string[] {
  const tokens = value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1);
  return [...new Set(tokens.flatMap((token) => [token, singularize(token)]))];
}

function singularize(token: string): string {
  if (token.length > 3 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}
