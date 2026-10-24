import { plainObject } from '../../../../packages/plugins/src/identity.ts';
import type { PluginSchema } from '../../../../packages/protocol/src/plugins.ts';

/** Stored credential paths describe stored values; input privacy comes from that contribution's own schema. */
export function rememberInputSecrets(schema: PluginSchema, input: unknown, remember: (value: unknown) => void) {
  const visited = new Map<object, Set<unknown>>();
  let remaining = 10000;
  const visit = (node: unknown, value: unknown, depth: number) => {
    if (!plainObject(node)) return;
    if (depth > 32 || --remaining < 0) throw new Error('Plugin input secret schema exceeds the supported traversal limit.');
    let values = visited.get(node); if (values?.has(value)) return; if (!values) { values = new Set(); visited.set(node, values); } values.add(value);
    if (node.writeOnly === true) { remember(value); return; }
    if (typeof node.$ref === 'string' && (node.$ref === '#' || node.$ref.startsWith('#/'))) {
      let referenced: unknown = schema;
      if (node.$ref !== '#') {
        for (const part of node.$ref.slice(2).split('/')) {
          let key: string; try { key = decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~'); } catch { throw new Error('Plugin input secret schema has an invalid local reference.'); }
          referenced = plainObject(referenced) ? referenced[key] : undefined;
        }
      }
      visit(referenced, value, depth + 1);
    }
    if (plainObject(value)) {
      const properties = plainObject(node.properties) ? node.properties : {}, patterns = plainObject(node.patternProperties) ? Object.entries(node.patternProperties).map(([pattern, property]) => [new RegExp(pattern), property] as const) : [];
      for (const [key, item] of Object.entries(value)) {
        let declared = Object.hasOwn(properties, key); if (declared) visit(properties[key], item, depth + 1);
        for (const [pattern, property] of patterns) if (pattern.test(key)) { declared = true; visit(property, item, depth + 1); }
        if (!declared) visit(node.additionalProperties, item, depth + 1);
        visit(node.unevaluatedProperties, item, depth + 1);
      }
      for (const keyword of ['dependencies', 'dependentSchemas']) if (plainObject(node[keyword])) for (const [key, dependency] of Object.entries(node[keyword])) if (Object.hasOwn(value, key)) visit(dependency, value, depth + 1);
    }
    if (Array.isArray(value)) for (const [index, item] of value.entries()) {
      if (Array.isArray(node.prefixItems) && index < node.prefixItems.length) visit(node.prefixItems[index], item, depth + 1);
      if (Array.isArray(node.items)) visit(index < node.items.length ? node.items[index] : node.additionalItems, item, depth + 1);
      else visit(node.items, item, depth + 1);
      visit(node.contains, item, depth + 1); visit(node.unevaluatedItems, item, depth + 1);
    }
    for (const branch of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(node[branch])) for (const candidate of node[branch]) visit(candidate, value, depth + 1);
    for (const branch of ['not', 'if', 'then', 'else']) visit(node[branch], value, depth + 1);
  };
  visit(schema, input, 0);
}
