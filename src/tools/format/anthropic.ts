import type { ToolDefinition } from '../Tool.js';
import { zodToJsonSchema } from './jsonschema.js';

export function formatAnthropicTools(tools: ToolDefinition[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: zodToJsonSchema(tool.inputSchema),
  }));
}
