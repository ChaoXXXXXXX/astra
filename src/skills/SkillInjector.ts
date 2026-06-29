import type { Skill } from './Skill.js';

export class SkillInjector {
  inject(skills: Skill[], options: { maxCharsPerSkill?: number } = {}): string {
    if (skills.length === 0) return '';
    const maxChars = options.maxCharsPerSkill ?? 3000;
    return skills
      .map((skill) => {
        const body = compact(skill.body.trim(), maxChars);
        return [`## Skill: ${skill.name}`, `Source: ${skill.source}`, `Tools: ${skill.tools.join(', ') || 'none'}`, '', body].join(
          '\n',
        );
      })
      .join('\n\n');
  }
}

function compact(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars).trimEnd()}\n... skill truncated ...`;
}
