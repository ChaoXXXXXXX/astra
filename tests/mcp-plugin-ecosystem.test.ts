import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { describe, expect, test } from 'vitest';
import { loadProjectMcpServers } from '../src/mcp/McpConfig.js';
import { McpStdioClient } from '../src/mcp/McpStdioClient.js';
import { McpToolLoader } from '../src/mcp/McpToolLoader.js';
import { PluginManager } from '../src/plugins/PluginManager.js';
import { PluginToolLoader } from '../src/plugins/PluginToolLoader.js';
import { SkillLoader } from '../src/skills/SkillLoader.js';
import { createBuiltinToolRegistry } from '../src/tools/builtin/index.js';
import { loadCustomTools } from '../src/tools/custom/index.js';
import { ToolExecutor } from '../src/tools/ToolExecutor.js';
import { ToolRegistry } from '../src/tools/ToolRegistry.js';
import { Workspace } from '../src/workspace/Workspace.js';

async function tempWorkspace() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'vibe-mcp-plugin-'));
  await mkdir(path.join(workspace, '.vibe'), { recursive: true });
  return workspace;
}

async function writeEchoMcpConfig(workspace: string, name = 'echo') {
  await writeFile(
    path.join(workspace, '.vibe/mcp.json'),
    JSON.stringify(
      {
        servers: {
          [name]: {
            enabled: true,
            command: process.execPath,
            args: [path.join(process.cwd(), 'tests/fixtures/mcp/echo-server.mjs')],
            permission: 'auto',
            readOnly: true,
          },
        },
      },
      null,
      2,
    ),
  );
}

async function createExamplePluginSource() {
  const plugin = await mkdtemp(path.join(tmpdir(), 'vibe-example-plugin-'));
  await mkdir(path.join(plugin, 'tools'), { recursive: true });
  await writeFile(
    path.join(plugin, 'plugin.json'),
    JSON.stringify(
      {
        name: 'example-plugin',
        version: '0.1.0',
        enabled: true,
        description: 'Example plugin.',
        tools: [
          {
            type: 'local',
            name: 'example_uppercase',
            description: 'Uppercase text.',
            module: 'tools/uppercase.ts',
            export: 'default',
            permission: 'auto',
            readOnly: true,
            inputSchema: {
              type: 'object',
              properties: {
                text: { type: 'string' },
              },
              required: ['text'],
            },
          },
        ],
      },
      null,
      2,
    ),
  );
  await writeFile(
    path.join(plugin, 'tools/uppercase.ts'),
    [
      'export default async function uppercase(input: { text: string }) {',
      '  return { content: input.text.toUpperCase() };',
      '}',
      '',
    ].join('\n'),
  );
  return plugin;
}

async function createMcpSkillPluginSource() {
  const plugin = await mkdtemp(path.join(tmpdir(), 'vibe-mcp-skill-plugin-'));
  await mkdir(path.join(plugin, 'mcp'), { recursive: true });
  await mkdir(path.join(plugin, 'skills/echo'), { recursive: true });
  await writeFile(
    path.join(plugin, 'plugin.json'),
    JSON.stringify(
      {
        name: 'mcp-skill-plugin',
        version: '0.1.0',
        enabled: true,
        skills: ['skills/echo/SKILL.md'],
        mcpServers: {
          plugin_echo: {
            enabled: true,
            command: process.execPath,
            args: ['mcp/echo-server.mjs'],
            permission: 'auto',
            readOnly: true,
          },
        },
      },
      null,
      2,
    ),
  );
  await writeFile(
    path.join(plugin, 'skills/echo/SKILL.md'),
    ['---', 'name: echo-plugin', 'description: Use plugin echo workflows.', 'tools:', '  - mcp_plugin_echo_echo', '---', '# Echo', 'Use echo.', ''].join(
      '\n',
    ),
  );
  await writeFile(path.join(plugin, 'mcp/echo-server.mjs'), await readFile(path.join(process.cwd(), 'tests/fixtures/mcp/echo-server.mjs')));
  return plugin;
}

async function runCli(workspace: string, args: string[]) {
  return execa(path.join(process.cwd(), 'node_modules/.bin/tsx'), [path.join(process.cwd(), 'src/cli/index.ts'), ...args], {
    cwd: workspace,
    env: { DEEPSEEK_API_KEY: 'sk-test' },
    reject: false,
  });
}

describe('MCP and plugin local ecosystem', () => {
  test('loads project MCP server config and calls a stdio MCP tool', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeEchoMcpConfig(workspaceRoot);
    const servers = await loadProjectMcpServers(new Workspace(workspaceRoot));

    expect(servers).toEqual([
      expect.objectContaining({
        name: 'echo',
        enabled: true,
        command: process.execPath,
        permission: 'auto',
        readOnly: true,
        toolPrefix: 'mcp_echo',
      }),
    ]);

    const client = new McpStdioClient(servers[0]);
    await client.initialize();
    const tools = await client.listTools();
    const result = await client.callTool('echo', { text: 'hello' });
    await client.close();

    expect(tools.map((tool) => tool.name)).toEqual(['echo']);
    expect(result.content).toEqual([{ type: 'text', text: 'hello' }]);
  });

  test('maps MCP tools into ToolDefinition entries and executes them through ToolExecutor', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeEchoMcpConfig(workspaceRoot);
    const workspace = new Workspace(workspaceRoot);
    const registry = new ToolRegistry();

    for (const tool of await new McpToolLoader(workspace).load()) registry.register(tool);
    const result = await new ToolExecutor(registry).execute('mcp_echo_echo', { text: 'from tool executor' }, { workspace });

    expect(registry.has('mcp_echo_echo')).toBe(true);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('from tool executor');
  });

  test('MCP tools use prefixed names and do not override built-in tools', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeEchoMcpConfig(workspaceRoot, 'grep');
    const workspace = new Workspace(workspaceRoot);
    const registry = createBuiltinToolRegistry(workspace);

    for (const tool of await new McpToolLoader(workspace).load()) {
      if (!registry.has(tool.name)) registry.register(tool);
    }

    expect(registry.has('grep')).toBe(true);
    expect(registry.has('mcp_grep_echo')).toBe(true);
    expect(registry.get('grep').description).toContain('Search files');
  });

  test('installs local plugins, toggles enabled state, and loads plugin local tools', async () => {
    const workspaceRoot = await tempWorkspace();
    const workspace = new Workspace(workspaceRoot);
    const manager = new PluginManager(workspace);
    const source = await createExamplePluginSource();

    const installed = await manager.installLocal(source);
    expect(installed.name).toBe('example-plugin');
    expect(await readFile(path.join(workspaceRoot, '.vibe/plugins/example-plugin/plugin.json'), 'utf8')).toContain(
      'example-plugin',
    );

    expect((await manager.list()).map((plugin) => plugin.name)).toEqual(['example-plugin']);

    const registry = new ToolRegistry();
    for (const tool of await new PluginToolLoader(workspace).load()) registry.register(tool);
    const result = await new ToolExecutor(registry).execute('example_uppercase', { text: 'vibe' }, { workspace });

    expect(result.content).toBe('VIBE');

    await manager.disable('example-plugin');
    expect((await manager.list())[0].enabled).toBe(false);
    expect(await new PluginToolLoader(workspace).load()).toEqual([]);

    await manager.enable('example-plugin');
    expect((await manager.list())[0].enabled).toBe(true);
    expect((await new PluginToolLoader(workspace).load()).map((tool) => tool.name)).toEqual(['example_uppercase']);
  });

  test('unified custom loading registers project MCP and plugin tools', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeEchoMcpConfig(workspaceRoot);
    await new PluginManager(new Workspace(workspaceRoot)).installLocal(await createExamplePluginSource());
    const workspace = new Workspace(workspaceRoot);
    const registry = createBuiltinToolRegistry(workspace);

    await loadCustomTools(workspace, registry);

    expect(registry.has('mcp_echo_echo')).toBe(true);
    expect(registry.has('example_uppercase')).toBe(true);
  });

  test('CLI lists and tests MCP servers and manages plugins', async () => {
    const workspaceRoot = await tempWorkspace();
    await writeEchoMcpConfig(workspaceRoot);
    const pluginSource = await createExamplePluginSource();
    const mcpPluginSource = await createMcpSkillPluginSource();

    const mcpList = await runCli(workspaceRoot, ['mcp', 'list']);
    const mcpTools = await runCli(workspaceRoot, ['mcp', 'tools', 'echo']);
    const mcpTest = await runCli(workspaceRoot, ['mcp', 'test', 'echo', 'echo', '{"text":"hi"}']);
    const install = await runCli(workspaceRoot, ['plugins', 'install-local', pluginSource]);
    const pluginsList = await runCli(workspaceRoot, ['plugins', 'list']);
    const disable = await runCli(workspaceRoot, ['plugins', 'disable', 'example-plugin']);
    const disabledList = await runCli(workspaceRoot, ['plugins', 'list']);
    const enable = await runCli(workspaceRoot, ['plugins', 'enable', 'example-plugin']);
    const enabledList = await runCli(workspaceRoot, ['plugins', 'list']);
    const installMcpPlugin = await runCli(workspaceRoot, ['plugins', 'install-local', mcpPluginSource]);
    const mcpListWithPlugin = await runCli(workspaceRoot, ['mcp', 'list']);
    const pluginMcpTools = await runCli(workspaceRoot, ['mcp', 'tools', 'plugin_echo']);
    const pluginMcpTest = await runCli(workspaceRoot, ['mcp', 'test', 'plugin_echo', 'echo', '{"text":"plugin hi"}']);

    expect(mcpList.exitCode).toBe(0);
    expect(mcpList.stdout).toContain('echo');
    expect(mcpTools.exitCode).toBe(0);
    expect(mcpTools.stdout).toContain('echo');
    expect(mcpTest.exitCode).toBe(0);
    expect(mcpTest.stdout).toContain('hi');
    expect(install.exitCode).toBe(0);
    expect(install.stdout).toContain('example-plugin');
    expect(pluginsList.stdout).toContain('example-plugin');
    expect(disable.exitCode).toBe(0);
    expect(disabledList.stdout).toContain('disabled');
    expect(enable.exitCode).toBe(0);
    expect(enabledList.stdout).toContain('enabled');
    expect(installMcpPlugin.exitCode).toBe(0);
    expect(mcpListWithPlugin.stdout).toContain('plugin_echo');
    expect(pluginMcpTools.exitCode).toBe(0);
    expect(pluginMcpTools.stdout).toContain('echo');
    expect(pluginMcpTest.exitCode).toBe(0);
    expect(pluginMcpTest.stdout).toContain('plugin hi');
  }, 60_000);

  test('CLI initializes and adds project MCP server config', async () => {
    const workspaceRoot = await tempWorkspace();

    const init = await runCli(workspaceRoot, ['mcp', 'init']);
    const add = await runCli(workspaceRoot, [
      'mcp',
      'add',
      'echo',
      '--command',
      process.execPath,
      '--permission',
      'auto',
      '--read-only',
      path.join(process.cwd(), 'tests/fixtures/mcp/echo-server.mjs'),
    ]);
    const list = await runCli(workspaceRoot, ['mcp', 'list']);
    const raw = await readFile(path.join(workspaceRoot, '.vibe/mcp.json'), 'utf8');
    const servers = await loadProjectMcpServers(new Workspace(workspaceRoot));

    expect(init.exitCode).toBe(0);
    expect(init.stdout).toContain('.vibe/mcp.json');
    expect(add.exitCode).toBe(0);
    expect(add.stdout).toContain('Added MCP server echo');
    expect(list.stdout).toContain('echo');
    expect(raw).toContain('"echo"');
    expect(servers).toEqual([
      expect.objectContaining({
        name: 'echo',
        command: process.execPath,
        args: [path.join(process.cwd(), 'tests/fixtures/mcp/echo-server.mjs')],
        permission: 'auto',
        readOnly: true,
      }),
    ]);
  });

  test('enabled plugins contribute MCP servers and skills, disabled plugins contribute neither', async () => {
    const workspaceRoot = await tempWorkspace();
    const workspace = new Workspace(workspaceRoot);
    const manager = new PluginManager(workspace);
    await manager.installLocal(await createMcpSkillPluginSource());

    const registry = createBuiltinToolRegistry(workspace);
    await loadCustomTools(workspace, registry);
    const skills = await new SkillLoader(workspaceRoot).loadAll();

    expect(registry.has('mcp_plugin_echo_echo')).toBe(true);
    expect(skills.map((skill) => skill.name)).toContain('echo-plugin');

    await manager.disable('mcp-skill-plugin');
    const disabledRegistry = createBuiltinToolRegistry(workspace);
    await loadCustomTools(workspace, disabledRegistry);
    const disabledSkills = await new SkillLoader(workspaceRoot).loadAll();

    expect(disabledRegistry.has('mcp_plugin_echo_echo')).toBe(false);
    expect(disabledSkills.map((skill) => skill.name)).not.toContain('echo-plugin');
  });
});
