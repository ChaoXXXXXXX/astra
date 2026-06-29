#!/usr/bin/env node
import path from 'node:path';
import { Command } from 'commander';
import { ConfigLoader } from '../config/ConfigLoader.js';
import { HookRunner } from '../hooks/HookRunner.js';
import { loadAllMcpServers } from '../mcp/McpConfig.js';
import { McpStdioClient, type McpCallResult } from '../mcp/McpStdioClient.js';
import { createModelRouter } from '../model/ModelFactory.js';
import { listConfiguredModels } from '../model/ModelCatalog.js';
import { ApprovalStore } from '../permission/ApprovalStore.js';
import { PermissionGuard } from '../permission/PermissionGuard.js';
import { formatPermissionProfile, formatPermissionRules } from '../permission/PermissionFormatter.js';
import { PermissionRuleStore } from '../permission/PermissionRuleStore.js';
import { PluginManager } from '../plugins/PluginManager.js';
import { formatSandboxProfile, formatSandboxVerification, formatSandboxVerificationSkipped, sandboxVerificationPassed } from '../sandbox/SandboxFormatter.js';
import { inspectSandbox } from '../sandbox/SandboxStatus.js';
import { ResumeService } from '../session/ResumeService.js';
import { SessionStore } from '../session/SessionStore.js';
import { SkillLoader } from '../skills/SkillLoader.js';
import { BackgroundTaskStore } from '../tasks/BackgroundTaskStore.js';
import { formatAgentResultComparison, formatAgentTaskBoard, formatTaskDetail, formatTaskList } from '../tasks/TaskFormatter.js';
import { createBuiltinToolRegistry } from '../tools/builtin/index.js';
import { loadCustomTools } from '../tools/custom/index.js';
import { OpenApiToolImporter } from '../tools/custom/OpenApiToolImporter.js';
import { ToolExecutor } from '../tools/ToolExecutor.js';
import { TraceFormatter } from '../trace/TraceFormatter.js';
import { aggregateUsageEvents } from '../cost/CostEstimator.js';
import { formatMemoryList } from '../memory/MemoryFormatter.js';
import { MemoryManager } from '../memory/MemoryManager.js';
import { ScopedMemoryStore } from '../memory/ScopedMemoryStore.js';
import { VibeError } from '../utils/errors.js';
import { Workspace } from '../workspace/Workspace.js';
import { ProcessRunner } from '../workspace/ProcessRunner.js';
import { CheckpointManager } from '../workspace/CheckpointManager.js';
import { formatCheckpointDetail, formatCheckpointList, formatCheckpointRestorePreview } from '../workspace/CheckpointFormatter.js';
import { AgentRunner } from '../agent/AgentRunner.js';
import { parseSubagentMention } from '../agent/SubagentMention.js';
import { SubagentTeamRunner } from '../agent/SubagentTeamRunner.js';
import type { SubagentName } from '../agent/SubagentRunner.js';
import { formatSubagentProfiles, loadSubagentProfiles, validSubagentName } from '../agent/SubagentRegistry.js';
import { ContextBuilder } from '../context/ContextBuilder.js';
import { EvalRunner } from '../evals/EvalRunner.js';
import { ChatSession } from './chat/ChatSession.js';
import { formatDoctorReport, runDoctor } from './commands/doctor.js';
import { initializeVibeProject } from './commands/init.js';
import { addProjectMcpServer, initProjectMcpConfig } from './commands/mcp.js';
import { createProjectSkill, parseSkillTools } from './commands/skills.js';
import { buildStatusReport } from './commands/status.js';
import { parseSlashCommand } from './slash/parser.js';
import { TuiWorkbench } from './tui/TuiWorkbench.js';
import type { TuiWorkbenchOptions } from './tui/TuiTypes.js';
import { createReadlineApprovalPrompt, type ApprovalPrompt } from './ui/approvalPrompt.js';
import { renderMarkdown } from './ui/markdown.js';
import { addWorkspaceDirectory, formatAddWorkspaceDirectoryResult, formatWorkspaceDirectories } from './commands/workspace.js';

const program = new Command();
const cliVersion = '0.1.0';
program.name('vibe').description('Pure CLI coding agent runtime').version(cliVersion);

program.command('init').description('Initialize .vibe configuration').action(async () => {
  await initializeVibeProject(process.cwd());
  console.log('Initialized .vibe');
});

program
  .command('config')
  .argument('<action>', 'get or set')
  .argument('[key]')
  .argument('[value]')
  .action(async (action, key, value) => {
    const loader = new ConfigLoader(process.cwd());
    if (action === 'get') {
      console.log(await loader.get(key));
      return;
    }
    if (action === 'set' && key) {
      await loader.set(key, value);
      console.log(`Set ${key}`);
      return;
    }
    throw new Error('Usage: vibe config get [key] | vibe config set <key> <value>');
  });

program.command('doctor').description('Check local tool availability').action(async () => {
  const result = await runDoctor(process.cwd());
  console.log(formatDoctorReport(result));
  if (!result.ok) process.exitCode = 1;
});

program.command('status').description('Show workspace and runtime status').action(async () => {
  console.log(await buildStatusReport(process.cwd()));
});

const workspaceCommand = program.command('workspace').description('Manage workspace folders');
workspaceCommand.action(async () => {
  console.log(await formatWorkspaceDirectories(process.cwd()));
});
workspaceCommand.command('list').description('List workspace folders').action(async () => {
  console.log(await formatWorkspaceDirectories(process.cwd()));
});
workspaceCommand.command('add').argument('<path>').description('Add another folder to the current workspace').action(async (directory) => {
  console.log(formatAddWorkspaceDirectoryResult(await addWorkspaceDirectory(process.cwd(), directory)));
});

program.command('add-dir').argument('<path>').description('Add another folder to the current workspace').action(async (directory) => {
  console.log(formatAddWorkspaceDirectoryResult(await addWorkspaceDirectory(process.cwd(), directory)));
});

const sandboxCommand = program.command('sandbox').description('Manage Docker sandbox enforcement');
sandboxCommand.action(async () => {
  await printSandboxProfile();
});
sandboxCommand.command('status').description('Show sandbox status').action(async () => {
  await printSandboxProfile();
});
sandboxCommand.command('enable').description('Enable Docker sandbox and auto-sandbox permissions').action(async () => {
  await printSandboxProfile({ action: 'enable', failOnUnavailable: true });
});
sandboxCommand.command('verify').description('Run an isolated Docker sandbox self-test').action(async () => {
  await printSandboxProfile({ action: 'verify', failOnUnavailable: true });
});
sandboxCommand.command('disable').description('Disable Docker sandbox').action(async () => {
  await printSandboxProfile({ action: 'disable' });
});

const sessionsCommand = program.command('sessions').description('Manage sessions');
sessionsCommand.action(async () => {
  const sessions = await new SessionStore(process.cwd()).list();
  printSessionRows(sessions);
});
sessionsCommand.command('list').description('List sessions').action(async () => {
  const sessions = await new SessionStore(process.cwd()).list();
  printSessionRows(sessions);
});
sessionsCommand.command('show').argument('<id>').description('Show a session recovery summary').action(async (id) => {
  const store = new SessionStore(process.cwd());
  const result = await new ResumeService(store).resume(id);
  console.log(new TraceFormatter().text(result.session, result.recovery));
});
sessionsCommand.command('rm').aliases(['remove', 'delete']).argument('<id>').description('Remove a local session record').action(async (id) => {
  const removed = await new SessionStore(process.cwd()).remove(id);
  console.log(`Removed session ${removed.id}`);
});
sessionsCommand.command('clean').description('Remove completed local session records').action(async () => {
  const removed = await new SessionStore(process.cwd()).cleanCompleted();
  console.log(`Removed ${removed.length} completed session${removed.length === 1 ? '' : 's'}`);
});
sessionsCommand.command('keep').argument('<count>').description('Keep only the most recent local sessions').action(async (count) => {
  const parsed = Number(count);
  if (!Number.isInteger(parsed) || parsed < 0) throw new VibeError('Usage: sessions keep <count>');
  const removed = await new SessionStore(process.cwd()).keepRecent(parsed);
  console.log(`Kept ${parsed} most recent session${parsed === 1 ? '' : 's'}; removed ${removed.length}`);
});
sessionsCommand.command('rename').argument('<id>').argument('<name...>').description('Rename a local session').action(async (id, nameParts: string[]) => {
  const renamed = await new SessionStore(process.cwd()).rename(id, nameParts.join(' '));
  console.log(`Renamed session ${renamed.id} to ${renamed.name}`);
});

function printSessionRows(sessions: Array<{ id: string; status: string; mode: string; updatedAt: string; task: string; name?: string }>): void {
  for (const session of sessions) console.log(`${session.id}\t${session.status}\t${session.mode}\t${session.updatedAt}\t${session.name ?? session.task}`);
}

const tasksCommand = program.command('tasks').description('Manage background tasks');
tasksCommand.action(async () => {
  console.log(formatTaskList(await new BackgroundTaskStore(process.cwd()).list()));
});
tasksCommand.command('list').description('List background tasks').action(async () => {
  console.log(formatTaskList(await new BackgroundTaskStore(process.cwd()).list()));
});
tasksCommand.command('show').argument('<id>').description('Show background task detail').action(async (id) => {
  console.log(formatTaskDetail(await new BackgroundTaskStore(process.cwd()).load(id)));
});

const agentsCommand = program.command('agents').description('Run and inspect parallel subagent teams');
agentsCommand.action(async () => {
  console.log(formatAgentTaskBoard(await new BackgroundTaskStore(process.cwd()).list()));
});
agentsCommand.command('list').description('List agent team and subagent tasks').action(async () => {
  console.log(formatAgentTaskBoard(await new BackgroundTaskStore(process.cwd()).list()));
});
agentsCommand.command('show').argument('<id>').description('Show agent task detail').action(async (id) => {
  console.log(formatTaskDetail(await new BackgroundTaskStore(process.cwd()).load(id)));
});
agentsCommand.command('compare').argument('<id>').description('Compare subagent results for a team task').action(async (id) => {
  console.log(formatAgentResultComparison(await new BackgroundTaskStore(process.cwd()).load(id)));
});
agentsCommand.command('profiles').description('List built-in and project-defined subagent profiles').action(async () => {
  console.log(formatSubagentProfiles(await loadSubagentProfiles(await loadConfiguredWorkspace())));
});
agentsCommand.command('cancel').argument('<id>').description('Mark a running agent task as cancelled').action(async (id) => {
  const task = await new BackgroundTaskStore(process.cwd()).cancel(id);
  console.log(formatTaskDetail(task));
});
agentsCommand
  .command('run')
  .argument('<task...>')
  .option('--agents <names>', 'Comma-separated subagents, default ExploreAgent,ReviewAgent,TestAgent')
  .description('Run selected subagents in parallel')
  .action(async (taskParts: string[], options) => {
    const task = taskParts.join(' ').trim();
    const agents = typeof options.agents === 'string' ? parseSubagentNames(options.agents) : undefined;
    const result = await (await createSubagentTeamRunner()).runTeam({ task, agents });
    console.log(result.summary);
    if (result.taskId) console.log(`Task: ${result.taskId}`);
  });

const permissionsCommand = program.command('permissions').description('Manage persistent permission rules');
permissionsCommand.action(async () => {
  const config = await new ConfigLoader(process.cwd()).load();
  console.log(formatPermissionProfile({ mode: config.permissions.mode, rules: await new PermissionRuleStore(process.cwd()).list() }));
});
permissionsCommand.command('list').description('List permission rules').action(async () => {
  console.log(formatPermissionRules(await new PermissionRuleStore(process.cwd()).list()));
});
permissionsCommand
  .command('allow')
  .argument('<tool>')
  .argument('[pattern...]')
  .description('Persistently allow a tool, optionally matching input text')
  .action(async (tool, patternParts: string[] = []) => {
    const rules = await new PermissionRuleStore(process.cwd()).add({
      tool,
      pattern: patternParts.join(' ') || '*',
      decision: 'allow',
      reason: 'user rule',
    });
    console.log(formatPermissionRules(rules));
  });
permissionsCommand
  .command('deny')
  .argument('<tool>')
  .argument('[pattern...]')
  .description('Persistently deny a tool, optionally matching input text')
  .action(async (tool, patternParts: string[] = []) => {
    const rules = await new PermissionRuleStore(process.cwd()).add({
      tool,
      pattern: patternParts.join(' ') || '*',
      decision: 'deny',
      reason: 'user rule',
    });
    console.log(formatPermissionRules(rules));
  });
permissionsCommand.command('clear').description('Clear permission rules').action(async () => {
  await new PermissionRuleStore(process.cwd()).clear();
  console.log('Permission rules: none');
});
permissionsCommand
  .command('mode')
  .argument('<mode>', 'ask, accept-edits, auto-sandbox, or yolo')
  .description('Set the permission mode')
  .action(async (mode) => {
    const parsed = parsePermissionMode(mode);
    await new ConfigLoader(process.cwd()).set('permissions.mode', parsed);
    console.log(formatPermissionProfile({ mode: parsed, rules: await new PermissionRuleStore(process.cwd()).list() }));
  });
permissionsCommand.command('trust').description('Minimize permission prompts for a trusted local workspace').action(async () => {
  const store = new PermissionRuleStore(process.cwd());
  await new ConfigLoader(process.cwd()).set('permissions.mode', 'yolo');
  const existing = await store.list();
  if (!existing.some((rule) => rule.tool === 'delete_file' && rule.decision === 'allow' && (rule.pattern || '*') === '*')) {
    await store.add({ tool: 'delete_file', pattern: '*', decision: 'allow', reason: 'trust profile' });
  }
  console.log(formatPermissionProfile({ mode: 'yolo', rules: await store.list() }));
});
permissionsCommand.command('safe').description('Restore approval prompts and clear persistent permission rules').action(async () => {
  await new ConfigLoader(process.cwd()).set('permissions.mode', 'ask');
  await new PermissionRuleStore(process.cwd()).clear();
  console.log(formatPermissionProfile({ mode: 'ask', rules: [] }));
});

const memoryCommand = program.command('memory').description('Manage scoped memory');
memoryCommand.action(async () => {
  console.log(formatMemoryList(await new ScopedMemoryStore(process.cwd()).list()));
});
memoryCommand.command('list').description('List scoped memory entries').action(async () => {
  console.log(formatMemoryList(await new ScopedMemoryStore(process.cwd()).list()));
});
memoryCommand.command('show').argument('<scope>').argument('[id]').description('Show scoped memory').action(async (scope, id) => {
  console.log(await new ScopedMemoryStore(process.cwd()).show(scope, id));
});
memoryCommand
  .command('add')
  .argument('<scope>')
  .argument('<content...>')
  .option('--id <id>', 'Agent or session id for scoped memory')
  .description('Add scoped memory')
  .action(async (scope, contentParts: string[], options) => {
    const entry = await new ScopedMemoryStore(process.cwd()).add({
      scope,
      id: options.id,
      content: contentParts.join(' '),
      source: 'manual',
    });
    console.log(formatMemoryList([entry]));
  });
memoryCommand.command('proposals').argument('<sessionId>').description('Show memory proposals for a session').action(async (sessionId) => {
  const session = await new SessionStore(process.cwd()).load(sessionId);
  const proposals = await new MemoryManager(process.cwd()).proposeFromSession(session);
  if (proposals.length === 0) {
    console.log('Memory proposals: none');
    return;
  }
  console.log(['Memory proposals:', ...proposals.map((proposal) => `${proposal.type}\t${proposal.confidence}\t${proposal.content}`)].join('\n'));
});

program
  .command('resume')
  .argument('<id>')
  .option('--json', 'Print machine-readable recovery state')
  .option('--continue', 'Continue from a recovered interrupted session')
  .option('--force', 'Allow continuing a completed or non-continuable session')
  .description('Resume a session summary')
  .action(async (id, options) => {
    const store = new SessionStore(process.cwd());
    const service = new ResumeService(store);
    if (options.json) {
      const result = await service.resume(id);
      console.log(JSON.stringify({ ...new TraceFormatter().json(result.session, result.recovery), rehydrated: result.rehydrated, resumePrompt: result.resumePrompt }, null, 2));
      return;
    }
    if (options.continue) {
      const followup = await service.createFollowUp(id, { force: Boolean(options.force) });
      const runner = await createAgentRunner();
      const result = await runner.run({
        task: followup.resumePrompt,
        mode: followup.parent.mode,
        sessionId: followup.session.id,
        initialMessages: followup.rehydrated.messages,
        resumePrompt: followup.resumePrompt,
      });
      console.log(renderMarkdown(result.summary));
      console.log(`Session: ${result.sessionId}`);
      return;
    }
    const result = await service.resume(id);
    console.log(new TraceFormatter().markdown(result.session, result.recovery));
  });

program
  .command('fork')
  .argument('<id>')
  .argument('[task...]')
  .description('Fork a session')
  .action(async (id, taskParts: string[]) => {
    const forked = await new SessionStore(process.cwd()).fork(id, taskParts.join(' ') || 'forked session');
    console.log(forked.id);
  });

program
  .command('trace')
  .argument('<id>')
  .option('--format <format>', 'text, json, or md', 'text')
  .option('--json')
  .option('--md')
  .description('Show session trace')
  .action(async (id, options) => {
    const store = new SessionStore(process.cwd());
    const session = await store.load(id);
    const formatter = new TraceFormatter();
    const format = options.json ? 'json' : options.md ? 'md' : options.format;
    if (format === 'json') console.log(JSON.stringify(formatter.json(session), null, 2));
    else if (format === 'md') console.log(formatter.markdown(session));
    else console.log(formatter.text(session));
  });

const checkpointsCommand = program.command('checkpoints').description('List, inspect, and restore workspace checkpoints');
checkpointsCommand.action(async () => {
  console.log(formatCheckpointList(await new CheckpointManager(new Workspace(process.cwd())).list()));
});
checkpointsCommand.command('list').description('List checkpoints').action(async () => {
  console.log(formatCheckpointList(await new CheckpointManager(new Workspace(process.cwd())).list()));
});
checkpointsCommand.command('show').argument('<checkpointId>', 'checkpoint id or latest').description('Show checkpoint detail').action(async (id) => {
  console.log(formatCheckpointDetail(await new CheckpointManager(new Workspace(process.cwd())).resolve(id)));
});
checkpointsCommand.command('diff').argument('<checkpointId>', 'checkpoint id or latest').description('Preview checkpoint restore impact').action(async (id) => {
  console.log(formatCheckpointRestorePreview(await new CheckpointManager(new Workspace(process.cwd())).previewRestore(id)));
});
checkpointsCommand.command('restore').argument('<checkpointId>', 'checkpoint id or latest').description('Restore a checkpoint').action(async (id) => {
  const checkpoint = await new CheckpointManager(new Workspace(process.cwd())).restore(id);
  console.log(`Restored checkpoint ${checkpoint.id}`);
});

program
  .command('undo')
  .option('--preview', 'Preview the latest checkpoint restore without applying it')
  .description('Restore the latest workspace checkpoint')
  .action(async (options) => {
    const manager = new CheckpointManager(new Workspace(process.cwd()));
    if (options.preview) {
      console.log(formatCheckpointRestorePreview(await manager.previewRestore('latest')));
      return;
    }
    const checkpoint = await manager.restore('latest');
    console.log(`Restored checkpoint ${checkpoint.id}`);
  });

program.command('rollback').argument('<checkpointId>').description('Rollback a checkpoint').action(async (id) => {
  const checkpoint = await new CheckpointManager(new Workspace(process.cwd())).restore(id);
  console.log(`Restored checkpoint ${checkpoint.id}`);
});

const tools = program.command('tools').description('Manage tools');
tools.command('list').action(async () => {
  const workspace = await loadConfiguredWorkspace();
  const registry = createBuiltinToolRegistry(workspace);
  await loadCustomTools(workspace, registry);
  registry.list().forEach((tool) => console.log(`${tool.name}\t${tool.permission}\t${tool.description}`));
});
tools.command('test').argument('<name>').argument('[input]').action(async (name, input = '{}') => {
  const workspace = await loadConfiguredWorkspace();
  const registry = createBuiltinToolRegistry(workspace);
  await loadCustomTools(workspace, registry);
  const result = await new ToolExecutor(registry).execute(name, JSON.parse(input), { workspace });
  console.log(result.content);
});
tools.command('import-openapi').argument('<fileOrUrl>').action(async (fileOrUrl) => {
  const result = await new OpenApiToolImporter(await loadConfiguredWorkspace()).importToHttpToolsConfig(fileOrUrl);
  console.log(`Imported ${result.count} OpenAPI tools to ${result.file}`);
});

const mcp = program.command('mcp').description('Manage MCP servers');
mcp.command('init').description('Create .vibe/mcp.json if it does not exist').action(async () => {
  const result = await initProjectMcpConfig(process.cwd());
  console.log(`${result.created ? 'Created' : 'Exists'} ${path.relative(process.cwd(), result.path)}`);
});
mcp
  .command('add')
  .argument('<name>')
  .argument('[args...]')
  .requiredOption('--command <command>', 'MCP stdio server command')
  .option('--permission <permission>', 'auto, ask, dangerous, or deny', 'ask')
  .option('--read-only', 'Mark server tools as read-only')
  .option('--disabled', 'Add the server disabled')
  .option('--tool-prefix <prefix>', 'Override generated MCP tool prefix')
  .option('--env <pair...>', 'Environment variable pairs, KEY=VALUE')
  .option('--force', 'Replace an existing server entry')
  .description('Add a local stdio MCP server to .vibe/mcp.json')
  .action(async (name, args: string[], options) => {
    const result = await addProjectMcpServer(process.cwd(), {
      name,
      command: options.command,
      args,
      env: options.env,
      permission: options.permission,
      readOnly: Boolean(options.readOnly),
      enabled: !options.disabled,
      toolPrefix: options.toolPrefix,
      force: Boolean(options.force),
    });
    console.log(`Added MCP server ${result.name} to ${path.relative(process.cwd(), result.path)}`);
  });
mcp.command('list').description('List configured MCP servers').action(async () => {
  const servers = await loadAllMcpServers(await loadConfiguredWorkspace());
  for (const server of servers) {
    console.log(`${server.name}\t${server.enabled ? 'enabled' : 'disabled'}\t${server.command} ${server.args.join(' ')}`.trim());
  }
});
mcp.command('tools').argument('<server>').description('List tools exposed by an MCP server').action(async (serverName) => {
  const server = await findMcpServer(serverName);
  const client = new McpStdioClient(server);
  try {
    const tools = await client.listTools();
    for (const tool of tools) console.log(`${tool.name}\t${tool.description ?? ''}`);
  } finally {
    await client.close();
  }
});
mcp.command('test').argument('<server>').argument('<tool>').argument('[input]').description('Invoke one MCP tool').action(
  async (serverName, toolName, input = '{}') => {
    const server = await findMcpServer(serverName);
    const client = new McpStdioClient(server);
    try {
      const result = await client.callTool(toolName, JSON.parse(input));
      console.log(formatMcpCallResult(result));
    } finally {
      await client.close();
    }
  },
);

const plugins = program.command('plugins').description('Manage local plugins');
plugins.command('list').description('List installed plugins').action(async () => {
  const entries = await new PluginManager(await loadConfiguredWorkspace()).list();
  for (const plugin of entries) {
    const status = plugin.error ? 'invalid' : plugin.enabled ? 'enabled' : 'disabled';
    console.log(`${plugin.name}\t${status}\t${plugin.version ?? ''}\t${plugin.description ?? plugin.error ?? ''}`.trim());
  }
});
plugins.command('install-local').argument('<path>').description('Install a local plugin directory').action(async (sourcePath) => {
  const plugin = await new PluginManager(await loadConfiguredWorkspace()).installLocal(sourcePath);
  console.log(`Installed ${plugin.name}@${plugin.version}`);
});
plugins.command('enable').argument('<name>').description('Enable an installed plugin').action(async (name) => {
  await new PluginManager(await loadConfiguredWorkspace()).enable(name);
  console.log(`Enabled ${name}`);
});
plugins.command('disable').argument('<name>').description('Disable an installed plugin').action(async (name) => {
  await new PluginManager(await loadConfiguredWorkspace()).disable(name);
  console.log(`Disabled ${name}`);
});

const models = program.command('models').description('Inspect configured models');
models.command('list').description('List primary and fallback models').action(async () => {
  await initializeVibeProject(process.cwd());
  const config = await new ConfigLoader(process.cwd()).load();
  for (const model of listConfiguredModels(config)) {
    console.log(`${model.role}\t${model.provider}\t${model.name}\t${model.baseUrl ?? ''}`.trim());
  }
});

program
  .command('cost')
  .argument('<sessionId>')
  .option('--json', 'Print machine-readable cost summary')
  .description('Show model usage and estimated cost for a session')
  .action(async (sessionId, options) => {
    await initializeVibeProject(process.cwd());
    const config = await new ConfigLoader(process.cwd()).load();
    const session = await new SessionStore(process.cwd()).load(sessionId);
    const aggregate = aggregateUsageEvents(session.events, config.cost);
    const payload = { sessionId, ...aggregate };
    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`Session: ${sessionId}`);
    console.log(`Tokens: ${aggregate.totalTokens}`);
    console.log(`Estimated cost: ${aggregate.currency} ${aggregate.totalCost}`);
    if (aggregate.unpricedEvents) console.log(`Unpriced usage events: ${aggregate.unpricedEvents}`);
  });

program
  .command('eval')
  .argument('[file]', 'yaml eval file', 'tests/evals/coding-tasks.yaml')
  .option('--limit <n>', 'limit number of tasks')
  .description('Run yaml coding-agent evals')
  .action(async (file, options) => {
    const runner = new EvalRunner(process.cwd());
    const loaded = await runner.load(file);
    const limit = options.limit ? Number(options.limit) : undefined;
    const tasks = Number.isFinite(limit) ? loaded.slice(0, limit) : loaded;
    const report = await runner.runAll(tasks);
    console.log(`Eval passed ${report.passed}/${report.total}`);
    for (const result of report.results) {
      const mark = result.status === 'passed' ? 'PASS' : 'FAIL';
      console.log(`${mark}\t${result.id}\t${result.verifyCommand}\t${result.traceFile}`);
      if (result.error) console.log(result.error);
    }
    if (report.failed > 0) process.exitCode = 1;
  });

const skills = program.command('skills').description('Manage skills');
skills.command('list').action(async () => {
  const loaded = await new SkillLoader(process.cwd()).loadAll();
  loaded.forEach((skill) => console.log(`${skill.name}\t${skill.description}`));
});
skills
  .command('create')
  .argument('<name...>')
  .option('--description <description>', 'Skill trigger description')
  .option('--tools <tools>', 'Comma-separated tool names')
  .option('--permission <permission>', 'Permission preset', 'ask')
  .description('Create a project skill in .vibe/skills/<name>/SKILL.md')
  .action(async (nameParts: string[], options) => {
    const created = await createProjectSkill(process.cwd(), {
      name: nameParts.join(' '),
      description: options.description,
      tools: parseSkillTools(options.tools),
      permissionPreset: options.permission,
    });
    console.log(`Created skill ${created.name} at ${path.relative(process.cwd(), created.path)}`);
  });
skills.command('doctor').action(async () => {
  const loaded = await new SkillLoader(process.cwd()).loadAll();
  console.log(`Loaded ${loaded.length} skills`);
});

program.command('chat').description('Start interactive chat mode').action(runChat);
program.command('tui').description('Start the terminal product workbench').action(runTui);

program
  .command('context')
  .argument('[task...]')
  .option('--json', 'Print machine-readable context report')
  .description('Inspect selected context for a task')
  .action(async (taskParts: string[] = [], options) => {
    await initializeVibeProject(process.cwd());
    const config = await new ConfigLoader(process.cwd()).load();
    const task = taskParts.join(' ').trim() || 'inspect workspace context';
    const context = await new ContextBuilder(configuredWorkspace(config), { contextConfig: config.context }).build({
      task,
      mode: 'plan',
    });
    const payload = {
      task: context.task,
      mode: context.mode,
      files: context.files,
      repoMap: context.repoMap,
      compactSummary: context.compactSummary,
      buildReport: context.buildReport,
    };
    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`Context for: ${task}`);
    console.log(`Selected files: ${context.buildReport.selectedFiles.length}`);
    console.log(
      `Context usage: ${context.buildReport.usage.estimatedTokensAfter}/${context.buildReport.usage.tokenBudget} estimated tokens (${context.buildReport.usage.percentageOfBudget}%)`,
    );
    console.log(`Compact summary: ${context.buildReport.compactSummary.created ? 'created' : 'not needed'}`);
  });

program.argument('[task...]').action(async (taskParts: string[]) => {
  const task = taskParts.join(' ').trim();
  if (!task) {
    await runChat();
    return;
  }
  const mention = parseSubagentMention(task);
  if (mention) {
    const result = await (await createSubagentTeamRunner()).runTeam({ task: mention.task, agents: mention.agents });
    console.log(result.summary);
    if (result.taskId) console.log(`Task: ${result.taskId}`);
    return;
  }
  const slash = parseSlashCommand(task);
  const mode = slash?.name === 'plan' ? 'plan' : 'act';
  const actualTask = slash && ['plan', 'act'].includes(slash.name) ? slash.args : task;
  const result = await createAgentRunner().then((runner) => runner.run({ task: actualTask, mode }));
  console.log(renderMarkdown(result.summary));
  console.log(`Session: ${result.sessionId}`);
});

async function runChat(): Promise<void> {
  const approvalPrompt = createReadlineApprovalPrompt(process.stdin, process.stdout);
  const runner = await createAgentRunner({ approvalPrompt });
  const subagentNames = (await loadSubagentProfiles(await loadConfiguredWorkspace())).map((profile) => profile.name);
  let teamRunner: SubagentTeamRunner | undefined;
  await new ChatSession({
    output: process.stdout,
    input: process.stdin,
    subagentNames,
    runAgent: ({ mode, task, onEvent, signal }) => runner.run({ task, mode, onEvent, signal }),
    undoLastCheckpoint: async (action) => {
      const manager = new CheckpointManager(await loadConfiguredWorkspace());
      if (action === 'preview') return formatCheckpointRestorePreview(await manager.previewRestore('latest'));
      const checkpoint = await manager.restore('latest');
      return `Restored checkpoint ${checkpoint.id}`;
    },
    runAgents: async (task, agents, signal) => {
      teamRunner ??= await createSubagentTeamRunner({ approvalPrompt });
      const result = await teamRunner.runTeam({ task, agents, signal });
      return result.summary + (result.taskId ? `\nTask: ${result.taskId}` : '');
    },
  }).run();
}

async function runTui(): Promise<void> {
  await initializeVibeProject(process.cwd());
  let runner: AgentRunner | undefined;
  let teamRunner: SubagentTeamRunner | undefined;
  let activeApprovalPrompt: ApprovalPrompt | undefined;
  const fallbackApprovalPrompt = createReadlineApprovalPrompt(process.stdin, process.stdout);
  const options = createTuiWorkbenchOptions(async (input) => {
    runner ??= await createAgentRunner({
      approvalPrompt: (request) => (activeApprovalPrompt ?? fallbackApprovalPrompt)(request),
    });
    return runner.run(input);
  }, {
    installApprovalPrompt: (prompt) => {
      activeApprovalPrompt = prompt;
    },
    runAgents: async (task, agents) => {
      teamRunner ??= await createSubagentTeamRunner({
        approvalPrompt: (request) => (activeApprovalPrompt ?? fallbackApprovalPrompt)(request),
      });
      const result = await teamRunner.runTeam({ task, agents });
      return result.summary + (result.taskId ? `\nTask: ${result.taskId}` : '');
    },
  });
  const { runInkTui, shouldUseInkTui } = await import('./tui/ink/runInkTui.js');
  if (shouldUseInkTui({ legacyEnv: process.env.VIBE_TUI_LEGACY })) {
    await runInkTui(options, cliVersion);
    return;
  }
  await new TuiWorkbench(options).run();
}

function createTuiWorkbenchOptions(
  runAgent: TuiWorkbenchOptions['runAgent'],
  runtime: Pick<TuiWorkbenchOptions, 'installApprovalPrompt' | 'runAgents'> = {},
): TuiWorkbenchOptions {
  return {
    output: process.stdout,
    input: process.stdin,
    loadSnapshot: loadTuiSnapshot,
    statusReport: () => buildStatusReport(process.cwd()),
    workspaceReport: () => formatWorkspaceDirectories(process.cwd()),
    addWorkspaceDirectory: async (directory) => formatAddWorkspaceDirectoryResult(await addWorkspaceDirectory(process.cwd(), directory)),
    listSessions: () => new SessionStore(process.cwd()).list(),
    manageSessions: async (action) => {
      const store = new SessionStore(process.cwd());
      if (action.action === 'remove') {
        const removed = await store.remove(action.id);
        return `Removed session ${removed.id}`;
      }
      if (action.action === 'clean') {
        const removed = await store.cleanCompleted();
        return `Removed ${removed.length} completed session${removed.length === 1 ? '' : 's'}`;
      }
      if (action.action === 'keep') {
        const removed = await store.keepRecent(action.count);
        return `Kept ${action.count} most recent session${action.count === 1 ? '' : 's'}; removed ${removed.length}`;
      }
      const renamed = await store.rename(action.id, action.name);
      return `Renamed ${renamed.id} to ${renamed.name}`;
    },
    resumeSession: async (sessionId) => {
      const result = await new ResumeService(new SessionStore(process.cwd())).resume(sessionId);
      return {
        sessionId: result.session.id,
        task: result.session.task,
        continuable: result.recovery.continuable,
        resumePoint: result.recovery.resumePoint,
        reconstructedMessages: result.recovery.reconstructedMessages,
        pendingToolCalls: result.recovery.pendingToolCalls.length,
        warnings: result.recovery.warnings.map((warning) => warning.code),
        messages: result.rehydrated.messages,
      };
    },
    traceReport: async (sessionId) => {
      const session = await new SessionStore(process.cwd()).load(sessionId);
      return new TraceFormatter().text(session);
    },
    contextReport: async (task) => {
      const config = await new ConfigLoader(process.cwd()).load();
      const context = await new ContextBuilder(configuredWorkspace(config), { contextConfig: config.context }).build({
        task,
        mode: 'plan',
      });
      return [
        `Context for: ${task}`,
        `Selected files: ${context.buildReport.selectedFiles.length}`,
        `Context usage: ${context.buildReport.usage.estimatedTokensAfter}/${context.buildReport.usage.tokenBudget} estimated tokens (${context.buildReport.usage.percentageOfBudget}%)`,
        `Compact summary: ${context.buildReport.compactSummary.created ? 'created' : 'not needed'}`,
      ].join('\n');
    },
    mcpReport: async () => {
      const servers = await loadAllMcpServers(await loadConfiguredWorkspace());
      if (servers.length === 0) return 'MCP servers: none';
      return ['MCP servers:', ...servers.map((server) => `${server.name}\t${server.enabled ? 'enabled' : 'disabled'}\t${server.command} ${server.args.join(' ')}`.trim())].join(
        '\n',
      );
    },
    pluginsReport: async () => {
      const entries = await new PluginManager(await loadConfiguredWorkspace()).list();
      if (entries.length === 0) return 'Plugins: none';
      return [
        'Plugins:',
        ...entries.map((plugin) => {
          const status = plugin.error ? 'invalid' : plugin.enabled ? 'enabled' : 'disabled';
          return `${plugin.name}\t${status}\t${plugin.version ?? ''}\t${plugin.description ?? plugin.error ?? ''}`.trim();
        }),
      ].join('\n');
    },
    modelsReport: async () => {
      const config = await new ConfigLoader(process.cwd()).load();
      const models = listConfiguredModels(config);
      return ['Models:', ...models.map((model) => `${model.role}\t${model.provider}\t${model.name}\t${model.baseUrl ?? ''}`.trim())].join('\n');
    },
    tasksReport: async () => formatTaskList(await new BackgroundTaskStore(process.cwd()).list()),
    checkpointsReport: async (checkpointId) => {
      const manager = new CheckpointManager(await loadConfiguredWorkspace());
      if (checkpointId) return formatCheckpointDetail(await manager.resolve(checkpointId));
      return formatCheckpointList(await manager.list());
    },
    checkpointDiffReport: async (checkpointId) => {
      return formatCheckpointRestorePreview(await new CheckpointManager(await loadConfiguredWorkspace()).previewRestore(checkpointId));
    },
    restoreCheckpoint: async (checkpointId) => {
      const checkpoint = await new CheckpointManager(await loadConfiguredWorkspace()).restore(checkpointId);
      return `Restored checkpoint ${checkpoint.id}`;
    },
    sandboxReport: async (action) => (await buildSandboxProfileReport(action)).report,
    agentsReport: async (taskId, view = 'detail') => {
      const store = new BackgroundTaskStore(process.cwd());
      if (taskId && view === 'compare') return formatAgentResultComparison(await store.load(taskId));
      if (taskId) return formatTaskDetail(await store.load(taskId));
      return formatAgentTaskBoard(await store.list());
    },
    agentProfilesReport: async () => formatSubagentProfiles(await loadSubagentProfiles(await loadConfiguredWorkspace())),
    fileMentionsReport: async () => (await (await loadConfiguredWorkspace()).listFileMentions('**/*')).slice(0, 1000),
    cancelAgentTask: async (taskId) => {
      const store = new BackgroundTaskStore(process.cwd());
      return formatTaskDetail(await store.cancel(taskId));
    },
    runAgents: runtime.runAgents,
    permissionsReport: async () => {
      const config = await new ConfigLoader(process.cwd()).load();
      return formatPermissionProfile({ mode: config.permissions.mode, rules: await new PermissionRuleStore(process.cwd()).list() });
    },
    updatePermissions: async (action) => {
      const store = new PermissionRuleStore(process.cwd());
      if (action.action === 'allow' || action.action === 'deny') {
        const rules = await store.add({
          tool: action.tool,
          pattern: action.pattern || '*',
          decision: action.action,
          reason: 'tui rule',
        });
        return formatPermissionRules(rules);
      }
      if (action.action === 'clear') {
        await store.clear();
        return 'Permission rules: none';
      }
      if (action.action === 'profile') {
        if (action.profile === 'trust') {
          await new ConfigLoader(process.cwd()).set('permissions.mode', 'yolo');
          const existing = await store.list();
          if (!existing.some((rule) => rule.tool === 'delete_file' && rule.decision === 'allow' && (rule.pattern || '*') === '*')) {
            await store.add({ tool: 'delete_file', pattern: '*', decision: 'allow', reason: 'trust profile' });
          }
          return formatPermissionProfile({ mode: 'yolo', rules: await store.list() });
        }
        await new ConfigLoader(process.cwd()).set('permissions.mode', 'ask');
        await store.clear();
        return formatPermissionProfile({ mode: 'ask', rules: [] });
      }
      await new ConfigLoader(process.cwd()).set('permissions.mode', action.mode);
      return formatPermissionProfile({ mode: action.mode, rules: await store.list() });
    },
    memoryReport: async () => formatMemoryList(await new ScopedMemoryStore(process.cwd()).list()),
    costReport: async (sessionId) => {
      const config = await new ConfigLoader(process.cwd()).load();
      const session = await new SessionStore(process.cwd()).load(sessionId);
      const aggregate = aggregateUsageEvents(session.events, config.cost);
      return [
        `Session: ${sessionId}`,
        `Tokens: ${aggregate.totalTokens}`,
        `Estimated cost: ${aggregate.currency} ${aggregate.totalCost}`,
        ...(aggregate.unpricedEvents ? [`Unpriced usage events: ${aggregate.unpricedEvents}`] : []),
      ].join('\n');
    },
    runAgent,
    installApprovalPrompt: runtime.installApprovalPrompt,
  };
}

async function loadTuiSnapshot() {
  const config = await new ConfigLoader(process.cwd()).load();
  const workspace = configuredWorkspace(config);
  const [sandboxStatus, sessions, mcpServers, plugins] = await Promise.all([
    inspectSandbox(process.cwd(), { config: config.sandbox }),
    new SessionStore(process.cwd()).list(),
    loadAllMcpServers(workspace),
    new PluginManager(workspace).list(),
  ]);
  return {
    workspace: process.cwd(),
    provider: config.model.provider,
    model: config.model.name,
    sandbox: sandboxStatus.state,
    permissionMode: config.permissions.mode,
    sessions: sessions.length,
    mcpServers: mcpServers.length,
    plugins: plugins.length,
  };
}

async function loadConfiguredWorkspace(): Promise<Workspace> {
  const config = await new ConfigLoader(process.cwd()).load();
  return configuredWorkspace(config);
}

function configuredWorkspace(config: Awaited<ReturnType<ConfigLoader['load']>>): Workspace {
  return new Workspace(process.cwd(), config.workspace.denyFiles, config.workspace.additionalDirectories);
}

type SandboxProfileAction = 'enable' | 'disable' | 'status' | 'verify';

async function printSandboxProfile(options: { action?: SandboxProfileAction; failOnUnavailable?: boolean } = {}): Promise<void> {
  const result = await buildSandboxProfileReport(options.action);
  console.log(result.report);
  if (options.failOnUnavailable && result.status.state === 'unavailable') process.exitCode = 1;
  if (options.action === 'verify' && !result.ok) process.exitCode = 1;
}

async function buildSandboxProfileReport(action?: SandboxProfileAction): Promise<{ report: string; status: Awaited<ReturnType<typeof inspectSandbox>>; ok: boolean }> {
  await initializeVibeProject(process.cwd());
  const loader = new ConfigLoader(process.cwd());
  if (action === 'enable') {
    await loader.set('sandbox.enabled', true);
    await loader.set('permissions.mode', 'auto-sandbox');
  }
  if (action === 'disable') {
    const before = await loader.load();
    await loader.set('sandbox.enabled', false);
    if (before.permissions.mode === 'auto-sandbox') await loader.set('permissions.mode', 'ask');
  }
  const config = await loader.load();
  const status = await inspectSandbox(process.cwd(), { config: config.sandbox });
  const profile = formatSandboxProfile({ config: config.sandbox, permissionMode: config.permissions.mode, status });
  if (action !== 'verify') return { report: profile, status, ok: status.state !== 'unavailable' };
  if (status.state !== 'enforced') {
    const verification = formatSandboxVerificationSkipped(status);
    return { report: `${profile}\n\n${verification}`, status, ok: false };
  }

  const verification = formatSandboxVerification(await new ProcessRunner(new Workspace(process.cwd())).run(sandboxVerificationCommand(), 30, {}));
  return { report: `${profile}\n\n${verification}`, status, ok: sandboxVerificationPassed(verification) };
}

function sandboxVerificationCommand(): string {
  const script = [
    "const fs = require('node:fs');",
    "const cwd = process.cwd();",
    "const secretName = ['DEEPSEEK', 'API', 'KEY'].join('_');",
    "const route = fs.existsSync('/proc/net/route') ? fs.readFileSync('/proc/net/route', 'utf8') : '';",
    "const hasExternalDefaultRoute = route.split(/\\n/).slice(1).some((line) => { const columns = line.trim().split(/\\s+/); return columns[0] !== 'lo' && columns[1] === '00000000'; });",
    "const mounts = fs.existsSync('/proc/mounts') ? fs.readFileSync('/proc/mounts', 'utf8') : '';",
    "const rootMount = mounts.split(/\\n/).map((line) => line.trim().split(/\\s+/)).find((columns) => columns[1] === '/');",
    "const rootfsReadOnly = Boolean(rootMount?.[3]?.split(',').includes('ro'));",
    "const workspaceProbe = cwd + '/.vibe-sandbox-verify-write-test';",
    "let workspaceWriteOk = false;",
    "try { fs.writeFileSync(workspaceProbe, 'ok'); fs.unlinkSync(workspaceProbe); workspaceWriteOk = true; } catch {}",
    "let rootWriteBlocked = false;",
    "try { fs.writeFileSync('/vibe-rootfs-write-test', 'blocked'); fs.unlinkSync('/vibe-rootfs-write-test'); } catch { rootWriteBlocked = true; }",
    "console.log('cwd=' + cwd);",
    "console.log('workspace=' + (fs.existsSync(cwd) ? 'mounted' : 'missing'));",
    "console.log('workspace-write=' + (workspaceWriteOk ? 'ok' : 'failed'));",
    "console.log('network=' + (hasExternalDefaultRoute ? 'reachable' : 'isolated'));",
    "console.log('rootfs=' + (rootfsReadOnly ? 'read-only' : 'writable'));",
    "console.log('root-write=' + (rootWriteBlocked ? 'blocked' : 'allowed'));",
    "console.log('secret=' + (process.env[secretName] ? 'present' : 'absent'));",
  ].join(' ');
  return `node -e ${JSON.stringify(script)}`;
}

async function findMcpServer(name: string) {
  const servers = await loadAllMcpServers(await loadConfiguredWorkspace());
  const server = servers.find((candidate) => candidate.name === name);
  if (!server) throw new Error(`MCP server not found: ${name}`);
  if (!server.enabled) throw new Error(`MCP server is disabled: ${name}`);
  return server;
}

function formatMcpCallResult(result: McpCallResult): string {
  if (!Array.isArray(result.content)) return JSON.stringify(result);
  return result.content
    .map((item) => {
      if (item.type === 'text') return String(item.text ?? '');
      return JSON.stringify(item);
    })
    .join('\n');
}

async function createAgentRunner(options: { approvalPrompt?: ApprovalPrompt } = {}): Promise<AgentRunner> {
  await initializeVibeProject(process.cwd());
  const config = await new ConfigLoader(process.cwd()).load();
  const workspace = configuredWorkspace(config);
  const sandboxStatus = await inspectSandbox(process.cwd(), { config: config.sandbox });
  const hookRunner = config.hooks.enabled ? new HookRunner(process.cwd(), config.hooks.configFile) : undefined;
  return new AgentRunner({
    workspace,
    model: createModelRouter(config.model, config.fallbackModels),
    permissionGuard: new PermissionGuard({ mode: config.permissions.mode, sandboxStatus }),
    approvalStore: new ApprovalStore(await new PermissionRuleStore(process.cwd()).list()),
    approvalPrompt: options.approvalPrompt ?? createReadlineApprovalPrompt(process.stdin, process.stdout),
    hookRunner,
    context: config.context,
    prompt: config.prompt,
    cost: config.cost,
    modelRuntime: {
      provider: config.model.provider,
      maxTokens: config.model.maxTokens,
      temperature: config.model.temperature,
    },
    verification: {
      enabled: config.verification.autoDetect,
      maxRepairRounds: config.verification.maxRepairRounds,
      commandTimeoutSeconds: config.verification.commandTimeoutSeconds,
    },
  });
}

async function createSubagentTeamRunner(options: { approvalPrompt?: ApprovalPrompt } = {}): Promise<SubagentTeamRunner> {
  await initializeVibeProject(process.cwd());
  const config = await new ConfigLoader(process.cwd()).load();
  const workspace = configuredWorkspace(config);
  const sandboxStatus = await inspectSandbox(process.cwd(), { config: config.sandbox });
  const hookRunner = config.hooks.enabled ? new HookRunner(process.cwd(), config.hooks.configFile) : undefined;
  const registry = createBuiltinToolRegistry(workspace);
  await loadCustomTools(workspace, registry);
  const contextBuilder = new ContextBuilder(workspace, {
    hookRunner,
    contextConfig: config.context,
  });
  const toolExecutor = new ToolExecutor(registry, {
    permissionGuard: new PermissionGuard({ mode: config.permissions.mode, sandboxStatus }),
    approvalStore: new ApprovalStore(await new PermissionRuleStore(process.cwd()).list()),
    approvalPrompt: options.approvalPrompt ?? createReadlineApprovalPrompt(process.stdin, process.stdout),
    hookRunner,
  });
  return new SubagentTeamRunner({
    workspace,
    model: createModelRouter(config.model, config.fallbackModels),
    contextBuilder,
    toolRegistry: registry,
    toolExecutor,
    sessionStore: new SessionStore(process.cwd()),
    taskStore: new BackgroundTaskStore(process.cwd()),
  });
}

function parseSubagentNames(value: string): SubagentName[] {
  const names = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const name of names) {
    if (!validSubagentName(name)) {
      throw new Error(`Invalid subagent name: ${name}`);
    }
  }
  return names as SubagentName[];
}

function parsePermissionMode(value: string): 'ask' | 'accept-edits' | 'auto-sandbox' | 'yolo' {
  if (value === 'ask' || value === 'accept-edits' || value === 'auto-sandbox' || value === 'yolo') return value;
  throw new Error(`Unknown permission mode: ${value}`);
}

await program.parseAsync(process.argv).catch((error) => {
  if (error instanceof VibeError) {
    console.error(error.message);
  } else if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(String(error));
  }
  process.exitCode = 1;
});
