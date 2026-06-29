import type { ToolDefinition } from '../Tool.js';
import { zodToJsonSchema } from './jsonschema.js';

export function formatOpenAITools(tools: ToolDefinition[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: zodToJsonSchema(tool.inputSchema),
    },
  }));
}
