import type { Workspace } from '../workspace/Workspace.js';
import type { ToolDefinition } from '../tools/Tool.js';
import { jsonSchemaToZod } from '../tools/custom/jsonSchemaToZod.js';
import { loadAllMcpServers, type McpServerConfig } from './McpConfig.js';
import { McpStdioClient, type McpCallResult } from './McpStdioClient.js';

export class McpToolLoader {
  constructor(
    readonly workspace: Workspace,
    readonly options: { servers?: McpServerConfig[] } = {},
  ) {}

  async load(): Promise<ToolDefinition[]> {
    const servers = this.options.servers ?? (await loadAllMcpServers(this.workspace));
    const definitions: ToolDefinition[] = [];
    for (const server of servers.filter((candidate) => candidate.enabled)) {
      const client = new McpStdioClient(server);
      try {
        const tools = await client.listTools();
        for (const tool of tools) {
          definitions.push({
            name: `${server.toolPrefix}_${tool.name}`,
            description: `[MCP:${server.name}] ${tool.description ?? tool.name}`,
            inputSchema: jsonSchemaToZod(tool.inputSchema),
            permission: server.permission,
            readOnly: server.readOnly,
            sandboxable: true,
            async execute(input, ctx) {
              const callClient = new McpStdioClient(server, { signal: ctx.signal });
              try {
                const result = await callClient.callTool(tool.name, input);
                return {
                  isError: Boolean(result.isError),
                  content: normalizeMcpContent(result),
                  data: result,
                  metadata: { mcpServer: server.name, mcpTool: tool.name },
                };
              } finally {
                await callClient.close();
              }
            },
          });
        }
      } finally {
        await client.close();
      }
    }
    return definitions;
  }
}

function normalizeMcpContent(result: McpCallResult): string {
  if (!Array.isArray(result.content)) return JSON.stringify(result);
  const text = result.content
    .map((item) => {
      if (item.type === 'text') return String(item.text ?? '');
      return JSON.stringify(item);
    })
    .join('\n')
    .trim();
  return text || JSON.stringify(result);
}
