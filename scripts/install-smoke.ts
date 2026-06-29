import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { validatePackageInstallMetadata } from '../src/smoke/PackageInstallCheck.js';

const root = process.cwd();
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as unknown;
const result = validatePackageInstallMetadata(pkg);

for (const check of result.checks) {
  console.log(`[${check.status}] ${check.id}: ${check.message}`);
}

await access(path.join(root, 'dist/index.js')).catch(() => {
  console.error('[error] dist: dist/index.js is missing; run pnpm build first');
  process.exitCode = 1;
});

if (!result.ok) process.exitCode = 1;
