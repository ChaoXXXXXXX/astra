import { z } from 'zod';
import type { ToolDefinition } from '../Tool.js';

export function toolToJsonSchema(tool: ToolDefinition): Record<string, unknown> {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: zodToJsonSchema(tool.inputSchema),
  };
}

export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const shape = (schema as any)._def?.shape;
  if (typeof shape === 'object') {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(shape)) {
      properties[key] = zodPrimitiveToJsonSchema(value as z.ZodTypeAny);
      const def = (value as any)._def;
      if (def?.type !== 'optional' && def?.typeName !== 'ZodOptional') required.push(key);
    }
    return { type: 'object', properties, required };
  }
  return { type: 'object', properties: {} };
}

function zodPrimitiveToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const def = (schema as any)._def;
  const type = def?.type ?? def?.typeName;
  if (type === 'string' || type === 'ZodString') return { type: 'string' };
  if (type === 'number' || type === 'ZodNumber') return { type: 'number' };
  if (type === 'boolean' || type === 'ZodBoolean') return { type: 'boolean' };
  if (type === 'array' || type === 'ZodArray') return { type: 'array' };
  if (type === 'optional' || type === 'ZodOptional') return zodPrimitiveToJsonSchema(def.innerType);
  return { type: 'string' };
}
