import type { Workspace } from '../../workspace/Workspace.js';
import { McpToolLoader } from '../../mcp/McpToolLoader.js';
import { PluginToolLoader } from '../../plugins/PluginToolLoader.js';
import type { ToolRegistry } from '../ToolRegistry.js';
import { HttpToolLoader } from './HttpToolLoader.js';
import { LocalToolLoader } from './LocalToolLoader.js';
import { ShellToolLoader } from './ShellToolLoader.js';

export async function loadCustomTools(workspace: Workspace, registry: ToolRegistry): Promise<void> {
  for (const loader of [
    new LocalToolLoader(workspace),
    new ShellToolLoader(workspace),
    new HttpToolLoader(workspace),
    new PluginToolLoader(workspace),
    new McpToolLoader(workspace),
  ]) {
    for (const tool of await loader.load()) {
      if (!registry.has(tool.name)) registry.register(tool);
    }
  }
}
