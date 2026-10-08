import type { ToolSchema } from './request.ts';

const schemaMaps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
const schemaValues = new Set(['items', 'additionalItems', 'contains', 'additionalProperties', 'unevaluatedProperties',
  'unevaluatedItems', 'propertyNames', 'not', 'if', 'then', 'else']);
const schemaArrays = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);

/** Provider schemas guide generation; Ada still validates against the complete original schema. */
function providerSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== 'uniqueItems').map(([key, value]) => {
    if (schemaMaps.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
      return [key, Object.fromEntries(Object.entries(value).map(([name, child]) => [name, providerSchema(child)]))];
    }
    if (schemaArrays.has(key) && Array.isArray(value)) return [key, value.map(providerSchema)];
    if (schemaValues.has(key)) return [key, Array.isArray(value) ? value.map(providerSchema) : providerSchema(value)];
    return [key, value];
  }));
}

export function openRouterTools(tools: ToolSchema[]): ToolSchema[] {
  return tools.map(tool => ({ ...tool, function: { ...tool.function,
    parameters: providerSchema(tool.function.parameters) as Record<string, unknown> } }));
}
