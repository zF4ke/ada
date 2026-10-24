import Ajv, { type ValidateFunction } from 'ajv';
import type { PluginManifest, PluginStateSchema, PluginStateSlot } from '../../protocol/src/plugins.ts';
import { canonical, digest, keys, localId, plainObject } from './identity.ts';

export const legacyStateSchemaId = 'ada:legacy';
export type PluginStateEnvelope = { revision: number; schemaId?: string; value: unknown };
const validators = new Map<string, ValidateFunction>();
function validator(schema: Record<string, unknown>) {
  const key = digest(canonical(schema)), cached = validators.get(key); if (cached) return cached;
  const result = new Ajv({ strict: false, allErrors: false }).compile(schema);
  if ('$async' in result && result.$async) throw new Error('Plugin state schemas must validate synchronously.'); validators.set(key, result);
  if (validators.size > 256) validators.delete(validators.keys().next().value!); return result;
}
function declaration(value: unknown): asserts value is PluginStateSchema {
  if (!plainObject(value) || typeof value.schemaId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,199}$/.test(value.schemaId) || !plainObject(value.schema)) throw new Error('Plugin state requires a stable schemaId and a JSON schema object.');
  validator(value.schema);
}
export function validateStateDeclarations(value: unknown): asserts value is PluginStateSlot[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 256) throw new Error('Invalid plugin state declarations.');
  const slots = new Set<string>();
  for (const item of value) {
    declaration(item); keys(item, ['slot', 'schemaId', 'schema', 'compatible']);
    const slot = (item as PluginStateSlot).slot;
    if (!localId(slot) || slots.has(slot) || item.schemaId === legacyStateSchemaId) throw new Error('Invalid or duplicate plugin state slot or reserved schemaId.'); slots.add(slot);
    const compatible = (item as PluginStateSlot).compatible;
    if (compatible !== undefined && (!Array.isArray(compatible) || compatible.length > 64)) throw new Error('Invalid plugin state compatibility declarations.');
    const identities = new Set([item.schemaId]);
    for (const schema of compatible ?? []) { declaration(schema); keys(schema, ['schemaId', 'schema']); if (identities.has(schema.schemaId)) throw new Error('Duplicate plugin state schema identity.'); identities.add(schema.schemaId); }
  }
}
export function stateSlotContract(manifest: PluginManifest, slot: string): PluginStateSlot {
  if (!localId(slot)) throw new Error('Invalid plugin state slot.');
  if (manifest.state === undefined) return { slot, schemaId: legacyStateSchemaId, schema: {} };
  const contract = manifest.state.find(item => item.slot === slot);
  if (!contract) throw new Error(`Plugin ${manifest.id} has no state contract for slot ${slot}. Keep the current version; declare compatibility before changing code.`);
  return contract;
}
export function validateStoredPluginState(manifest: PluginManifest, slot: string, raw: unknown): PluginStateEnvelope {
  const contract = stateSlotContract(manifest, slot);
  if (!plainObject(raw) || !Number.isSafeInteger(raw.revision) || Number(raw.revision) < 1 || !Object.hasOwn(raw, 'value') || raw.schemaId !== undefined && typeof raw.schemaId !== 'string') throw new Error(`Plugin ${manifest.id} slot ${slot} has an invalid saved state envelope.`);
  keys(raw, ['revision', 'schemaId', 'value']);
  const schemaId = raw.schemaId ?? legacyStateSchemaId;
  const accepted = [contract, ...contract.compatible ?? []].find(item => item.schemaId === schemaId);
  if (!accepted || !validator(accepted.schema)(raw.value)) throw new Error(`Plugin ${manifest.id} slot ${slot} cannot read saved schema ${schemaId}. Keep the current version or install a version declaring compatible state. Saved state was preserved.`);
  return raw as PluginStateEnvelope;
}
export function nextPluginState(manifest: PluginManifest, slot: string, revision: number, value: unknown): PluginStateEnvelope {
  const contract = stateSlotContract(manifest, slot);
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw new Error('Plugin state revision cannot advance safely. Saved state was preserved.');
  if (Buffer.byteLength(canonical(value)) > 1_000_000 || !validator(contract.schema)(value)) throw new Error(`Plugin ${manifest.id} slot ${slot} value does not match schema ${contract.schemaId} or exceeds its byte limit.`);
  return { revision: revision + 1, schemaId: contract.schemaId, value };
}
