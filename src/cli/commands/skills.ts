import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { VibeError } from '../../utils/errors.js';
import { initializeVibeProject } from './init.js';

export interface CreateSkillInput {
  name: string;
  description?: string;
  tools?: string[];
  permissionPreset?: string;
}

export interface CreatedSkill {
  name: string;
  path: string;
}

const defaultSkillTools = ['grep', 'read_file', 'apply_patch', 'run_tests'];

export async function createProjectSkill(workspaceRoot: string, input: CreateSkillInput): Promise<CreatedSkill> {
  await initializeVibeProject(workspaceRoot);
  const name = normalizeSkillName(input.name);
  const description = input.description?.trim() || `Use when working on ${humanizeSkillName(input.name)} tasks.`;
  const tools = input.tools?.length ? input.tools : defaultSkillTools;
  const permissionPreset = input.permissionPreset?.trim() || 'ask';
  const dir = path.join(workspaceRoot, '.vibe/skills', name);
  const file = path.join(dir, 'SKILL.md');
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(file, renderSkillMarkdown({ name, description, tools, permissionPreset, title: humanizeSkillName(input.name) }), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new VibeError(`Skill already exists: ${name}`);
    throw error;
  }
  return { name, path: file };
}

export function normalizeSkillName(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!normalized) throw new VibeError('Skill name must include at least one letter or digit.');
  if (normalized.length > 63) throw new VibeError('Skill name must be 63 characters or fewer after normalization.');
  return normalized;
}

export function parseSkillTools(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const tools = value
    .split(',')
    .map((tool) => tool.trim())
    .filter(Boolean);
  return tools.length ? tools : undefined;
}

function renderSkillMarkdown(input: { name: string; description: string; tools: string[]; permissionPreset: string; title: string }): string {
  const frontmatter = YAML.stringify({
    name: input.name,
    description: input.description,
    tools: input.tools,
    permissionPreset: input.permissionPreset,
  }).trimEnd();
  return [
    '---',
    frontmatter,
    '---',
    '',
    `# ${input.title} Skill`,
    '',
    '1. Read the user request and identify the relevant project files.',
    '2. Inspect the smallest useful set of files before editing.',
    '3. Make focused changes that match the project conventions.',
    '4. Run the most relevant verification command.',
    '5. Summarize what changed and what was verified.',
    '',
  ].join('\n');
}

function humanizeSkillName(value: string): string {
  const cleaned = value.trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  if (!cleaned) return 'Project';
  return cleaned.replace(/\b[a-z]/g, (char) => char.toUpperCase());
}
