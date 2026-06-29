import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { SystemPromptBuilder } from '../src/agent/SystemPromptBuilder.js';
import { commandFromInput } from '../src/cli/chat/ChatCommandRouter.js';
import { ContextBuilder } from '../src/context/ContextBuilder.js';
import { SkillInjector } from '../src/skills/SkillInjector.js';
import { SkillLoader } from '../src/skills/SkillLoader.js';
import { SkillMatcher } from '../src/skills/SkillMatcher.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function writeSkill(root: string, relativeDir: string, content: string) {
  const dir = path.join(root, relativeDir);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), content);
}

async function tempSkillWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-skills-'));
  const userRoot = await mkdtemp(path.join(tmpdir(), 'vibe-user-skills-'));
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
  await mkdir(path.join(workspace, 'src/main/java/com/example'), { recursive: true });
  await writeFile(path.join(workspace, 'src/main/java/com/example/AuthController.java'), 'class AuthController {}\n');
  await writeSkill(
    workspace,
    '.vibe/skills/spring-boot',
    [
      '---',
      'name: spring-boot',
      'description: Java Spring Boot controllers services Maven endpoints',
      'tools:',
      '  - grep',
      '  - read_file',
      '---',
      '# Spring Boot',
      'Keep controllers thin and put business logic in services.',
      '',
    ].join('\n'),
  );
  await writeSkill(
    workspace,
    '.vibe/skills/code-review',
    [
      '---',
      'name: code-review',
      'description: Review current diff for bugs regressions missing tests',
      'tools:',
      '  - git_diff',
      '---',
      '# Code Review',
      'Lead with bugs and missing verification.',
      '',
    ].join('\n'),
  );
  await writeSkill(
    userRoot,
    'write-tests',
    [
      '---',
      'name: write-tests',
      'description: Add focused regression tests before implementation',
      'tools:',
      '  - apply_patch',
      '  - run_tests',
      '---',
      '# Write Tests',
      'Write a failing test first.',
      '',
    ].join('\n'),
  );
  return { workspace, userSkillsDir: userRoot };
}

describe('stage 7 skills integration', () => {
  test('SkillLoader loads project and user skills with stable source metadata', async () => {
    const { workspace, userSkillsDir } = await tempSkillWorkspace();
    const skills = await new SkillLoader(workspace, userSkillsDir).loadAll();

    expect(skills.map((skill) => `${skill.source}:${skill.name}`)).toEqual(
      expect.arrayContaining(['project:spring-boot', 'project:code-review', 'user:write-tests']),
    );
    expect(skills.find((skill) => skill.name === 'spring-boot')?.body).toContain('controllers thin');
  });

  test('SkillMatcher ranks slash, description, task keyword, and context file matches', async () => {
    const { workspace, userSkillsDir } = await tempSkillWorkspace();
    const skills = await new SkillLoader(workspace, userSkillsDir).loadAll();
    const matcher = new SkillMatcher();

    expect(matcher.match('/write-tests auth login', skills).map((skill) => skill.name)[0]).toBe('write-tests');
    expect(matcher.match('review current diff for regressions', skills).map((skill) => skill.name)[0]).toBe('code-review');
    expect(
      matcher.match('add login endpoint', skills, {
        files: ['src/main/java/com/example/AuthController.java'],
        symbols: ['AuthController'],
      })[0].name,
    ).toBe('spring-boot');
  });

  test('ContextBuilder selects relevant skills and SystemPromptBuilder injects their instructions', async () => {
    const { workspace, userSkillsDir } = await tempSkillWorkspace();
    const context = await new ContextBuilder(new Workspace(workspace), { userSkillsDir }).build({
      task: '/spring-boot add login endpoint',
      mode: 'act',
    });
    const prompt = new SystemPromptBuilder().build(context);

    expect(context.skills.map((skill) => skill.name)).toContain('spring-boot');
    expect(prompt).toContain('## Active Skills');
    expect(prompt).toContain('## Skill: spring-boot');
    expect(prompt).toContain('Keep controllers thin');
  });

  test('SkillInjector bounds injected skill bodies and chat keeps custom slash commands visible', () => {
    const injected = new SkillInjector().inject(
      [
        {
          name: 'huge-skill',
          description: 'Long skill',
          tools: [],
          body: 'x'.repeat(5000),
          path: '/tmp/SKILL.md',
          source: 'project',
        },
      ],
      { maxCharsPerSkill: 120 },
    );

    expect(injected).toContain('## Skill: huge-skill');
    expect(injected.length).toBeLessThan(260);
    expect(commandFromInput('/spring-boot add endpoint')).toEqual({
      mode: 'act',
      task: '/spring-boot add endpoint',
      command: 'spring-boot',
    });
  });
});
