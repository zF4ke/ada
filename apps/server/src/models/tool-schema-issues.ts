import type { ErrorObject } from 'ajv';

const diagnosticLimits = { issues: 16, fieldCharacters: 512, propertyCharacters: 128 };
function diagnosticMessage(error: ErrorObject) {
  const message = (error.message ?? 'Schema mismatch.').slice(0, diagnosticLimits.fieldCharacters);
  const property = error.keyword === 'additionalProperties' ? error.params.additionalProperty : undefined;
  if (typeof property !== 'string') return message;
  const prefix = `${message.slice(0, diagnosticLimits.fieldCharacters / 2)}: `;
  let name = property.slice(0, diagnosticLimits.propertyCharacters);
  let quoted = JSON.stringify(name + (name.length < property.length ? '...' : ''));
  while (prefix.length + quoted.length > diagnosticLimits.fieldCharacters) {
    name = name.slice(0, -1); quoted = JSON.stringify(name + '...');
  }
  return prefix + quoted;
}
const pointer = (value: unknown, path: string): unknown => path.split('/').filter(Boolean).reduce<unknown>((current, key) =>
  current && typeof current === 'object' ? (current as Record<string, unknown>)[key.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined, value);
type UnionChoice = { schemaPath: string; instancePath: string; rejected: Set<number> };

/** Report the proposed variant's mistakes, without changing what the validator admits. */
export function toolSchemaIssues(errors: ErrorObject[] | null | undefined, schema: unknown, arguments_: unknown) {
  const choices = new Map<string, UnionChoice>();
  for (const error of errors ?? []) {
    if (error.keyword !== 'const') continue;
    const match = /^(.*\/(?:oneOf|anyOf))\/\d+\/properties\/[^/]+\/const$/.exec(error.schemaPath);
    if (!match) continue;
    const schemaPath = match[1]!, instancePath = error.instancePath.slice(0, error.instancePath.lastIndexOf('/'));
    const key = `${schemaPath}:${instancePath}`;
    if (choices.has(key)) continue;
    const branches = pointer(schema, schemaPath.replace(/^#/, ''));
    const proposed = pointer(arguments_, instancePath);
    if (!Array.isArray(branches) || !proposed || typeof proposed !== 'object') continue;
    const rejected = new Set<number>();
    branches.forEach((branch, index) => {
      for (const [property, constraint] of Object.entries(branch.properties ?? {})) {
        if (constraint && typeof constraint === 'object' && Object.hasOwn(constraint, 'const') && Object.hasOwn(proposed, property) &&
          (proposed as Record<string, unknown>)[property] !== (constraint as { const: unknown }).const) rejected.add(index);
      }
    });
    // Unknown discriminators need the complete diagnostic, rather than an empty list.
    if (rejected.size && rejected.size < branches.length) choices.set(key, { schemaPath, instancePath, rejected });
  }
  return (errors ?? []).filter(error => ![...choices.values()].some(choice => {
    if (error.instancePath !== choice.instancePath && !error.instancePath.startsWith(`${choice.instancePath}/`)) return false;
    if (error.schemaPath === choice.schemaPath) return true;
    return [...choice.rejected].some(index => error.schemaPath === `${choice.schemaPath}/${index}` || error.schemaPath.startsWith(`${choice.schemaPath}/${index}/`));
  })).slice(0, diagnosticLimits.issues).map(error => ({
    path: error.instancePath.slice(0, diagnosticLimits.fieldCharacters), schema: error.schemaPath.slice(0, diagnosticLimits.fieldCharacters),
    keyword: error.keyword, message: diagnosticMessage(error),
  }));
}
