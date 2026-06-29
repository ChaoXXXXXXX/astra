import type { DetectedTestCommand } from '../workspace/TestCommandDetector.js';

export interface RelatedTestPair {
  source: string;
  test: string;
}

export class RepoMap {
  render(input: {
    files: string[];
    detected?: DetectedTestCommand;
    packageManager?: string;
    mainPaths?: string[];
    relatedTests?: RelatedTestPair[];
  }): string {
    const projectType = input.detected?.projectType ?? 'Unknown';
    const testCommand = input.detected?.command ?? 'not detected';
    const important = input.files
      .filter((file) => /^(package\.json|pom\.xml|pyproject\.toml|go\.mod|Cargo\.toml|src\/|app|auth)/.test(file))
      .slice(0, 20);
    const lines = [
      `Project type: ${projectType}`,
      ...(input.packageManager ? [`Package manager: ${input.packageManager}`] : []),
      `Test command: ${testCommand}`,
      'Main paths:',
      ...((input.mainPaths ?? []).length ? (input.mainPaths ?? []).map((item) => `- ${item}`) : ['- not detected']),
      'Related tests:',
      ...((input.relatedTests ?? []).length
        ? (input.relatedTests ?? []).map((pair) => `- ${pair.source} -> ${pair.test}`)
        : ['- not detected']),
      'Important files:',
      ...important.map((file) => `- ${file}`),
    ];
    return lines.join('\n');
  }
}
