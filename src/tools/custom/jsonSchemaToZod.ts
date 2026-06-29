import { z } from 'zod';

export function jsonSchemaToZod(schema: any): z.ZodTypeAny {
  if (!schema || schema.type !== 'object') return z.object({});
  const shape: Record<string, z.ZodTypeAny> = {};
  const required = new Set<string>(schema.required ?? []);
  for (const [key, value] of Object.entries<any>(schema.properties ?? {})) {
    let field: z.ZodTypeAny;
    if (value.type === 'number' || value.type === 'integer') field = z.number();
    else if (value.type === 'boolean') field = z.boolean();
    else if (value.type === 'array') field = z.array(z.unknown());
    else field = z.string();
    shape[key] = required.has(key) ? field : field.optional();
  }
  return z.object(shape);
}
