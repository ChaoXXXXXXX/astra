import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import YAML from 'yaml';
import { PluginManager } from '../plugins/PluginManager.js';
import { resolvePluginPath } from '../plugins/PluginManifest.js';
import { Workspace } from '../workspace/Workspace.js';
import type { Skill } from './Skill.js';
import { SkillMatcher, type SkillMatchContext } from './SkillMatcher.js';

export class SkillLoader {
  constructor(
    readonly workspaceRoot: string,
    readonly userSkillsDir = path.join(process.env.HOME ?? '', '.vibe/skills'),
  ) {}

  async loadAll(): Promise<Skill[]> {
    const projectSkills = await this.loadFrom(path.join(this.workspaceRoot, '.vibe/skills'), 'project');
    const userSkills = await this.loadFrom(this.userSkillsDir, 'user').catch(() => []);
    const pluginSkills = await this.loadPluginSkills().catch(() => []);
    return [...projectSkills, ...userSkills, ...pluginSkills];
  }

  match(prompt: string, skills: Skill[], context?: SkillMatchContext): Skill[] {
    return new SkillMatcher().match(prompt, skills, context);
  }

  private async loadFrom(dir: string, source: Skill['source']): Promise<Skill[]> {
    const files = await fg('**/SKILL.md', { cwd: dir, absolute: true, onlyFiles: true }).catch(() => []);
    return Promise.all(files.map((file) => this.parse(file, source)));
  }

  private async loadPluginSkills(): Promise<Skill[]> {
    const manager = new PluginManager(new Workspace(this.workspaceRoot));
    const plugins = await manager.loadEnabled();
    const skills: Skill[] = [];
    for (const plugin of plugins) {
      for (const skillPath of plugin.skills) {
        skills.push(await this.parse(resolvePluginPath(plugin, skillPath), 'plugin'));
      }
    }
    return skills;
  }

  private async parse(file: string, source: Skill['source']): Promise<Skill> {
    const raw = await readFile(file, 'utf8');
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/m.exec(raw);
    const frontmatter = match ? (YAML.parse(match[1]) as any) : {};
    return {
      name: frontmatter.name ?? path.basename(path.dirname(file)),
      description: frontmatter.description ?? '',
      tools: frontmatter.tools ?? [],
      permissionPreset: frontmatter.permissionPreset,
      body: match ? match[2] : raw,
      path: file,
      source,
    };
  }
}
