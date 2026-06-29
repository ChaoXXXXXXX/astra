import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Workspace } from './Workspace.js';

export interface DetectedTestCommand {
  projectType: string;
  command: string;
}

export class TestCommandDetector {
  constructor(readonly workspace: Workspace) {}

  async detect(): Promise<DetectedTestCommand | undefined> {
    if (await exists(path.join(this.workspace.root, 'pom.xml'))) return { projectType: 'Maven', command: 'mvn test' };
    if (await exists(path.join(this.workspace.root, 'gradlew'))) return { projectType: 'Gradle', command: './gradlew test' };
    if (await exists(path.join(this.workspace.root, 'build.gradle'))) return { projectType: 'Gradle', command: 'gradle test' };
    if (await exists(path.join(this.workspace.root, 'package.json'))) {
      const pkg = JSON.parse(await readFile(path.join(this.workspace.root, 'package.json'), 'utf8')) as {
        packageManager?: string;
        scripts?: Record<string, string>;
      };
      const manager = pkg.packageManager?.startsWith('pnpm') ? 'pnpm' : 'npm';
      return { projectType: 'Node', command: pkg.scripts?.test ? `${manager} test` : `${manager} run test` };
    }
    if ((await exists(path.join(this.workspace.root, 'pyproject.toml'))) || (await exists(path.join(this.workspace.root, 'pytest.ini')))) {
      return { projectType: 'Python', command: 'pytest' };
    }
    if (await exists(path.join(this.workspace.root, 'go.mod'))) return { projectType: 'Go', command: 'go test ./...' };
    if (await exists(path.join(this.workspace.root, 'Cargo.toml'))) return { projectType: 'Rust', command: 'cargo test' };
    return undefined;
  }
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}
