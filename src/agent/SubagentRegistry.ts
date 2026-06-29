import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type { SessionMode } from '../session/Session.js';
import type { Workspace } from '../workspace/Workspace.js';

export type SubagentName = string;

export interface SubagentSpec {
  mode: SessionMode;
  instruction: string;
  description?: string;
  allowMutatingTools: boolean;
  extraAllowedTools?: string[];
}

export interface SubagentProfile {
  name: string;
  source: 'builtin' | 'project';
  spec: SubagentSpec;
}

export const builtinSubagents: Record<string, SubagentSpec> = {
  ExploreAgent: {
    mode: 'plan',
    allowMutatingTools: false,
    instruction: 'Explore the repository, identify relevant files, and avoid modifying the workspace.',
  },
  ImplementAgent: {
    mode: 'act',
    allowMutatingTools: true,
    instruction: 'Implement the requested change using the shared tool and permission runtime.',
  },
  ReviewAgent: {
    mode: 'plan',
    allowMutatingTools: false,
    instruction: 'Review for correctness risks, regressions, security issues, and missing verification.',
  },
  TestAgent: {
    mode: 'act',
    allowMutatingTools: false,
    extraAllowedTools: ['run_tests', 'run_command'],
    instruction: 'Run or inspect verification commands and summarize failures without editing files.',
  },
  MemoryAgent: {
    mode: 'plan',
    allowMutatingTools: false,
    instruction: 'Extract durable project conventions and memory proposals without writing memory directly.',
  },
};

export async function loadSubagentRegistry(workspace?: Workspace): Promise<Record<string, SubagentSpec>> {
  if (!workspace) return { ...builtinSubagents };
  const projectAgents = await loadProjectSubagents(workspace.root);
  return { ...builtinSubagents, ...projectAgents };
}

export async function loadSubagentProfiles(workspace?: Workspace): Promise<SubagentProfile[]> {
  const projectAgents = workspace ? await loadProjectSubagents(workspace.root) : {};
  return [
    ...Object.entries(builtinSubagents).map(([name, spec]) => ({ name, source: projectAgents[name] ? 'project' as const : 'builtin' as const, spec: projectAgents[name] ?? spec })),
    ...Object.entries(projectAgents)
      .filter(([name]) => !(name in builtinSubagents))
      .map(([name, spec]) => ({ name, source: 'project' as const, spec })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

export function formatSubagentProfiles(profiles: SubagentProfile[]): string {
  if (profiles.length === 0) return 'Subagent Profiles\nnone';
  return [
    'Subagent Profiles',
    'Name\tSource\tMode\tTools\tInstruction',
    ...profiles.map((profile) => {
      const tools = profile.spec.allowMutatingTools ? '*' : profile.spec.extraAllowedTools?.join(',') || 'read-only';
      const summary = profile.spec.description || profile.spec.instruction;
      return `${profile.name}\t${profile.source}\t${profile.spec.mode}\t${tools}\t${oneLine(summary, 120)}`;
    }),
  ].join('\n');
}

export function formatSubagentProfileHint(profiles: SubagentProfile[]): string {
  return profiles
    .map((profile) => {
      const tools = profile.spec.allowMutatingTools ? 'all tools' : profile.spec.extraAllowedTools?.join(', ') || 'read-only tools';
      const summary = profile.spec.description || profile.spec.instruction;
      return `${profile.name} (${profile.spec.mode}, ${tools}): ${oneLine(summary, 120)}`;
    })
    .join('; ');
}

export function validSubagentName(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(name);
}

async function loadProjectSubagents(workspaceRoot: string): Promise<Record<string, SubagentSpec>> {
  const dir = path.join(workspaceRoot, '.vibe/agents');
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const loaded: Record<string, SubagentSpec> = {};
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const file = path.join(dir, entry.name);
    const raw = await readFile(file, 'utf8');
    const parsed = parseProjectAgentMarkdown(raw, path.basename(entry.name, '.md'));
    if (!validSubagentName(parsed.name)) throw new Error(`Invalid subagent name: ${parsed.name}`);
    loaded[parsed.name] = parsed.spec;
  }
  return loaded;
}

function parseProjectAgentMarkdown(raw: string, fallbackName: string): { name: string; spec: SubagentSpec } {
  const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const metadata = frontmatter ? (YAML.parse(frontmatter[1]) as Record<string, unknown> | undefined) : undefined;
  const body = frontmatter ? raw.slice(frontmatter[0].length) : raw;
  const name = stringField(metadata?.name) || fallbackName;
  return {
    name,
    spec: {
      mode: parseMode(metadata?.mode),
      description: stringField(metadata?.description),
      instruction: body.trim() || `Run ${name} as a focused subagent.`,
      allowMutatingTools: Boolean(metadata?.allowMutatingTools),
      extraAllowedTools: parseTools(metadata?.tools),
    },
  };
}

function parseMode(value: unknown): SessionMode {
  if (value === 'act' || value === 'plan' || value === 'auto' || value === 'chat') return value;
  return 'plan';
}

function parseTools(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tools = value.map(String).filter(Boolean);
  return tools.length ? tools : undefined;
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function oneLine(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}
