import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { defaultConfig } from '../../config/defaults.js';

const defaultSkills: Record<string, string> = {
  debug: `---\nname: debug\ndescription: Debug failing tests, runtime errors, stack traces, and broken behavior.\ntools:\n  - repo_tree\n  - grep\n  - read_file\n  - apply_patch\n  - run_tests\n  - git_diff\npermissionPreset: ask\n---\n\n# Debug Skill\n\n1. Reproduce or inspect the failure.\n2. Read the smallest relevant source and test files before editing.\n3. Make the smallest patch.\n4. Run the most relevant test.\n5. Summarize root cause and verification.\n`,
  'code-review': `---\nname: code-review\ndescription: Review the current diff for bugs, regressions, and missing tests.\ntools:\n  - git_diff\n  - read_file\npermissionPreset: ask\n---\n\n# Code Review Skill\n\nPrioritize correctness risks, security issues, and missing verification.\n`,
  'write-tests': `---\nname: write-tests\ndescription: Add focused tests for existing behavior or a requested change.\ntools:\n  - grep\n  - read_file\n  - apply_patch\n  - run_tests\npermissionPreset: ask\n---\n\n# Write Tests Skill\n\nWrite the failing test first, then implement the smallest production change needed.\n`,
  refactor: `---\nname: refactor\ndescription: Refactor code while preserving behavior and verification.\ntools:\n  - grep\n  - read_file\n  - apply_patch\n  - run_tests\npermissionPreset: ask\n---\n\n# Refactor Skill\n\nKeep changes behavior-preserving and verify with the narrowest useful tests.\n`,
  'spring-boot': `---\nname: spring-boot\ndescription: Work on Java Spring Boot projects, controllers, services, Maven tests, and configuration.\ntools:\n  - grep\n  - read_file\n  - apply_patch\n  - run_tests\npermissionPreset: ask\n---\n\n# Spring Boot Skill\n\nPrefer service-level business logic, controller-thin design, and Maven test verification.\n`,
};

export async function initializeVibeProject(workspaceRoot: string): Promise<void> {
  const vibeDir = path.join(workspaceRoot, '.vibe');
  await mkdir(vibeDir, { recursive: true });
  await Promise.all(
    ['tools', 'skills', 'sessions', 'checkpoints', 'traces', 'cache'].map((dir) =>
      mkdir(path.join(vibeDir, dir), { recursive: true }),
    ),
  );
  await writeFile(path.join(vibeDir, 'config.yaml'), YAML.stringify(defaultConfig), { flag: 'wx' }).catch(
    ignoreExists,
  );
  await writeFile(path.join(vibeDir, 'VIBE.md'), defaultVibeMd(), { flag: 'wx' }).catch(ignoreExists);
  await writeFile(path.join(vibeDir, 'memory.md'), '# Project Memory\n', { flag: 'wx' }).catch(ignoreExists);
  await writeFile(path.join(vibeDir, 'learned-memory.jsonl'), '', { flag: 'wx' }).catch(ignoreExists);
  await writeFile(path.join(vibeDir, 'hooks.yaml'), 'hooks: {}\n', { flag: 'wx' }).catch(ignoreExists);
  for (const [name, content] of Object.entries(defaultSkills)) {
    const dir = path.join(vibeDir, 'skills', name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), content, { flag: 'wx' }).catch(ignoreExists);
  }
}

function defaultVibeMd(): string {
  return `# VIBE.md\n\n## Project Overview\nDescribe this repository and its architecture.\n\n## Commands\n- Test: auto-detect\n- Build: auto-detect\n\n## Architecture Rules\n- Keep changes small and focused.\n- Read relevant tests before editing production code.\n\n## Safety Rules\n- Do not read or modify secrets.\n- Ask before writing files or running commands.\n\n## Compact Instructions\nPreserve user goals, constraints, inspected files, current changes, and verification state.\n`;
}

function ignoreExists(error: NodeJS.ErrnoException): void {
  if (error.code !== 'EEXIST') throw error;
}
