import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { execa } from 'execa';
import { z } from 'zod';
import { CommandClassifier } from '../../permission/CommandClassifier.js';
import { PatchApplier } from '../../patch/PatchApplier.js';
import { GitService } from '../../workspace/GitService.js';
import { ProcessRunner } from '../../workspace/ProcessRunner.js';
import { TestCommandDetector } from '../../workspace/TestCommandDetector.js';
import type { Workspace } from '../../workspace/Workspace.js';
import type { ToolDefinition, ToolResult } from '../Tool.js';
import { ToolRegistry } from '../ToolRegistry.js';

export function createBuiltinToolRegistry(workspace: Workspace): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of builtinTools(workspace)) {
    registry.register(tool);
  }
  return registry;
}

function builtinTools(workspace: Workspace): ToolDefinition<any, any>[] {
  return [
    repoTreeTool(workspace),
    listFilesTool(workspace),
    readFileTool(workspace),
    grepTool(workspace),
    writeFileTool(workspace),
    editFileTool(workspace),
    deleteFileTool(workspace),
    applyPatchTool(workspace),
    runCommandTool(workspace),
    runTestsTool(workspace),
    gitStatusTool(workspace),
    gitDiffTool(workspace),
    gitCommitTool(workspace),
    checkpointTool(workspace),
    askUserTool(),
  ];
}

function repoTreeTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'repo_tree',
    description: 'Return a compact repository tree.',
    inputSchema: z.object({ maxDepth: z.number().int().positive().default(4).optional() }),
    permission: 'auto',
    readOnly: true,
    async execute(input) {
      const files = await workspace.listFiles('**/*');
      return { content: renderTree(files, input.maxDepth ?? 4), data: files };
    },
  };
}

function listFilesTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'list_files',
    description: 'List files matching a glob pattern.',
    inputSchema: z.object({ pattern: z.string().default('**/*') }),
    permission: 'auto',
    readOnly: true,
    async execute(input) {
      const files = await workspace.listFiles(input.pattern);
      return { content: files.join('\n'), data: files };
    },
  };
}

function readFileTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'read_file',
    description: 'Read a workspace file with line numbers.',
    inputSchema: z.object({
      path: z.string(),
      startLine: z.number().int().positive().optional(),
      endLine: z.number().int().positive().optional(),
    }),
    permission: 'auto',
    readOnly: true,
    async execute(input) {
      const raw = await workspace.readText(input.path);
      const lines = raw.split('\n');
      const start = input.startLine ?? 1;
      const end = Math.min(input.endLine ?? lines.length, lines.length);
      const selected = lines
        .slice(start - 1, end)
        .map((line, index) => `${start + index} | ${line}`)
        .join('\n');
      return {
        content: `File: ${input.path}\nLines: ${start}-${end}\n\n${selected}`,
        data: { path: input.path, startLine: start, endLine: end },
      };
    },
  };
}

function grepTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'grep',
    description: 'Search files for a pattern, preferring ripgrep when available.',
    inputSchema: z.object({
      pattern: z.string(),
      pathGlob: z.string().default('**/*').optional(),
      maxResults: z.number().int().positive().default(80).optional(),
      contextLines: z.number().int().nonnegative().default(0).optional(),
    }),
    permission: 'auto',
    readOnly: true,
    async execute(input) {
      const maxResults = input.maxResults ?? 80;
      const rgResult = await runRipgrep(workspace, input.pattern, input.pathGlob ?? '**/*', maxResults, input.contextLines ?? 0);
      if (rgResult) return rgResult;
      const matches: string[] = [];
      const files = await workspace.listFiles(input.pathGlob ?? '**/*');
      for (const file of files) {
        if (matches.length >= maxResults) break;
        const raw = await workspace.readText(file).catch(() => '');
        raw.split('\n').forEach((line, index) => {
          if (matches.length < maxResults && line.includes(input.pattern)) {
            matches.push(`${file}:${index + 1}: ${line}`);
          }
        });
      }
      return { content: matches.join('\n') || 'No matches', data: matches };
    },
  };
}

async function runRipgrep(
  workspace: Workspace,
  pattern: string,
  glob: string,
  maxResults: number,
  contextLines: number,
): Promise<ToolResult<string[]> | undefined> {
  if (workspace.additionalDirectories.length > 0) return undefined;
  const result = await execa('rg', ['-n', '--color', 'never', '-C', String(contextLines), '--glob', glob, pattern, '.'], {
    cwd: workspace.root,
    reject: false,
  }).catch(() => undefined);
  if (!result || (result.exitCode !== 0 && result.exitCode !== 1)) return undefined;
  const lines = result.stdout
    .split('\n')
    .filter(Boolean)
    .slice(0, maxResults)
    .map((line) => line.replace(/^\.\//, ''));
  return { content: lines.join('\n') || 'No matches', data: lines };
}

function writeFileTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'write_file',
    description: 'Write a file in the workspace.',
    inputSchema: z.object({ path: z.string(), content: z.string() }),
    permission: 'ask',
    readOnly: false,
    async execute(input) {
      await workspace.writeText(input.path, input.content);
      return { content: `Wrote ${input.path}` };
    },
  };
}

function editFileTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'edit_file',
    description: 'Perform an exact search and replace in a workspace file.',
    inputSchema: z.object({ path: z.string(), search: z.string(), replace: z.string() }),
    permission: 'ask',
    readOnly: false,
    async execute(input) {
      const raw = await workspace.readText(input.path);
      if (!raw.includes(input.search)) return { isError: true, content: `Search text not found in ${input.path}` };
      await workspace.writeText(input.path, raw.replace(input.search, input.replace));
      return { content: `Edited ${input.path}` };
    },
  };
}

function deleteFileTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'delete_file',
    description: 'Delete a workspace file.',
    inputSchema: z.object({ path: z.string() }),
    permission: 'dangerous',
    readOnly: false,
    async execute(input) {
      const resolved = await workspace.assertWritablePath(input.path);
      await unlink(resolved);
      return { content: `Deleted ${input.path}` };
    },
  };
}

function applyPatchTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'apply_patch',
    description: 'Apply a unified diff patch after validation and checkpointing.',
    inputSchema: z.object({ patch: z.string(), reason: z.string().optional() }),
    permission: 'ask',
    readOnly: false,
    async execute(input) {
      return new PatchApplier(workspace).apply(input);
    },
  };
}

function runCommandTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'run_command',
    description: 'Run a shell command in the workspace.',
    inputSchema: z.object({
      command: z.string(),
      reason: z.string().optional(),
      timeoutSeconds: z.number().int().positive().default(180).optional(),
    }),
    permission: 'ask',
    readOnly: false,
    sandboxable: true,
    timeoutMs: 190000,
    async execute(input, ctx) {
      const classification = new CommandClassifier().classify(input.command);
      if (classification.decision === 'deny') return { isError: true, content: classification.reason };
      const result = await new ProcessRunner(workspace).run(input.command, input.timeoutSeconds ?? 180, {}, { signal: ctx.signal });
      return {
        isError: result.exitCode !== 0 || result.aborted,
        content: compressOutput([result.stdout, result.stderr].filter(Boolean).join('\n')),
        data: result,
      };
    },
  };
}

function runTestsTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'run_tests',
    description: 'Detect and run the project test command.',
    inputSchema: z.object({ command: z.string().optional(), timeoutSeconds: z.number().int().positive().optional() }),
    permission: 'ask',
    readOnly: false,
    sandboxable: true,
    timeoutMs: 190000,
    async execute(input, ctx) {
      const detected = await new TestCommandDetector(workspace).detect();
      const command = input.command ?? detected?.command;
      if (!command) return { isError: true, content: 'No test command detected' };
      const result = await new ProcessRunner(workspace).run(command, input.timeoutSeconds ?? 180, {}, { signal: ctx.signal });
      return {
        isError: result.exitCode !== 0 || result.aborted,
        content: compressOutput([result.stdout, result.stderr].filter(Boolean).join('\n')),
        data: result,
      };
    },
  };
}

function gitStatusTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'git_status',
    description: 'Return git status --short.',
    inputSchema: z.object({}),
    permission: 'auto',
    readOnly: true,
    async execute() {
      const content = await new GitService(workspace).status();
      return { content: content || 'No changes' };
    },
  };
}

function gitDiffTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'git_diff',
    description: 'Return git diff.',
    inputSchema: z.object({}),
    permission: 'auto',
    readOnly: true,
    async execute() {
      const content = await new GitService(workspace).diff();
      return { content: content || 'No diff' };
    },
  };
}

function gitCommitTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'git_commit',
    description: 'Create a git commit.',
    inputSchema: z.object({ message: z.string() }),
    permission: 'ask',
    readOnly: false,
    async execute(input) {
      const content = await new GitService(workspace).commit(input.message);
      return { content };
    },
  };
}

function checkpointTool(workspace: Workspace): ToolDefinition<any, any> {
  return {
    name: 'create_checkpoint',
    description: 'Create a checkpoint for files before modification.',
    inputSchema: z.object({ files: z.array(z.string()), reason: z.string().optional() }),
    permission: 'auto',
    readOnly: false,
    async execute(input) {
      const { CheckpointManager } = await import('../../workspace/CheckpointManager.js');
      const metadata = await new CheckpointManager(workspace).create(input.files, input.reason ?? 'manual checkpoint');
      return { content: `Created checkpoint ${metadata.id}`, data: metadata };
    },
  };
}

function askUserTool(): ToolDefinition<any, any> {
  return {
    name: 'ask_user',
    description: 'Ask the user a question when required.',
    inputSchema: z.object({ question: z.string() }),
    permission: 'auto',
    readOnly: true,
    async execute(input) {
      return { content: `User input required: ${input.question}` };
    },
  };
}

function renderTree(files: string[], maxDepth: number): string {
  return files
    .filter((file) => file.split('/').length <= maxDepth)
    .map((file) => {
      const depth = file.split('/').length - 1;
      return `${'  '.repeat(depth)}- ${path.basename(file)}`;
    })
    .join('\n');
}

function compressOutput(output: string): string {
  if (output.length <= 20_000) return output;
  return `${output.slice(0, 8000)}\n\n... output truncated ...\n\n${output.slice(-12_000)}`;
}
