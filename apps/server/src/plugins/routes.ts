import { randomUUID } from 'node:crypto';
import type { PluginManagementCommand, PluginOwnerActionContext, PluginRef } from '../../../../packages/protocol/src/plugins.ts';
import { digest, plainObject, pluginId, validDigest } from '../../../../packages/plugins/src/identity.ts';
import type { createPluginServices } from '../plugin-services.ts';
import { ModelError } from '../models/json.ts';

type Services = Awaited<ReturnType<typeof createPluginServices>>;
const invalid = () => new ModelError('invalid_request', 'Choose a valid plugin action and refresh its package state before retrying.');
export async function pluginRoute(services: Services, method: string | undefined, path: string, read: () => Promise<unknown>, context: PluginOwnerActionContext): Promise<{ status: number; body: unknown } | null> {
  if (method === 'GET' && path === '/v1/plugins') return { status: 200, body: await services.manager.library() };
  if (method !== 'POST' || !['/v1/plugins/command', '/v1/plugins/catalog', '/v1/plugins/archive', '/v1/plugins/asset', '/v1/plugins/view'].includes(path)) return null;
  const input = await read(); if (!plainObject(input)) throw invalid();
  if (context.signal.aborted || !await context.authorize()) throw new ModelError('plugin_unavailable', 'Plugin management authority changed. Refresh before continuing.');
  try {
    if (path === '/v1/plugins/catalog') {
      if (Object.keys(input).some(key => key !== 'url') || typeof input.url !== 'string' || input.url.length > 8192) throw invalid(); return { status: 200, body: await services.manager.catalog(input.url, context.signal) };
    }
    if (path === '/v1/plugins/archive') {
      if (Object.keys(input).some(key => key !== 'reference') || !plainObject(input.reference) || !pluginId(input.reference.id) || typeof input.reference.version !== 'string' || !validDigest(input.reference.digest)) throw invalid();
      const bytes = await services.manager.archive(input.reference as PluginRef); return { status: 200, body: { base64: bytes.toString('base64'), sha256: digest(bytes), bytes: bytes.length } };
    }
    if (path === '/v1/plugins/asset') {
      if (Object.keys(input).some(key => !['reference', 'path'].includes(key)) || !plainObject(input.reference) || !pluginId(input.reference.id) || typeof input.reference.version !== 'string' || !validDigest(input.reference.digest) || typeof input.path !== 'string') throw invalid();
      return { status: 200, body: await services.manager.asset(input.reference as PluginRef, input.path) };
    }
    if (path === '/v1/plugins/view') {
      if (Object.keys(input).some(key => !['binding', 'viewId'].includes(key)) || !plainObject(input.binding) || typeof input.viewId !== 'string' || input.viewId.length > 64) throw invalid();
      return { status: 200, body: await services.manager.view(input.binding as import('../../../../packages/protocol/src/plugins.ts').PluginBinding, input.viewId) };
    }
    if (!['install', 'update', 'select', 'uninstall', 'cancel-pending', 'cancel-job', 'dismiss-job', 'action'].includes(String(input.kind))) throw invalid();
    const command = input as PluginManagementCommand;
    if (['select', 'update', 'uninstall', 'cancel-pending'].includes(command.kind) && (!Number.isSafeInteger(input.expectedGeneration) || Number(input.expectedGeneration) < 0)) throw invalid();
    if (command.kind === 'action' && (typeof command.commandId !== 'string' || !command.commandId || command.commandId.length > 200 || !plainObject(command.arguments))) throw invalid();
    if (command.kind === 'cancel-pending' && (typeof command.pendingId !== 'string' || !command.pendingId || command.pendingId.length > 64)) throw invalid();
    if (command.kind === 'uninstall' && command.disableDependents !== undefined && typeof command.disableDependents !== 'boolean') throw invalid();
    if ((command.kind === 'cancel-job' || command.kind === 'dismiss-job') && (typeof command.jobId !== 'string' || !/^[a-f0-9-]{36}$/.test(command.jobId))) throw invalid();
    const fast = command.kind === 'action' || command.kind === 'cancel-pending' || command.kind === 'cancel-job' || command.kind === 'dismiss-job';
    const body = fast ? await services.manager.manage(command, context) : await services.manager.submit(command, context);
    return { status: fast ? 200 : 202, body };
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw new ModelError('plugin_unavailable', error instanceof Error ? String(services.plugins.brokers.redact(error.message)) : 'The plugin action could not complete. The working release remains selected.');
  }
}

/** Compatibility paths come from enabled package metadata. Core routes are evaluated first. */
export async function legacyPluginRoute(services: Services, method: string | undefined, path: string, read: () => Promise<unknown>, context: PluginOwnerActionContext) {
  if (method !== 'GET' && method !== 'POST') return null;
  const declaration = await services.legacyRoute(path); if (!declaration) return null;
  let action = declaration.route.stateAction, input: Record<string, unknown> = {};
  if (method === 'POST') {
    const raw = await read(); if (!plainObject(raw) || typeof raw[declaration.route.actionField] !== 'string') throw invalid();
    const name = String(raw[declaration.route.actionField]); if (!Object.hasOwn(declaration.route.actions, name)) throw invalid(); action = declaration.route.actions[name]!;
    input = { ...raw }; delete input[declaration.route.actionField];
  }
  let result;
  try { result = await services.plugins.action(declaration.binding, action, input, { ...context, commandId: randomUUID() }); }
  catch (error) { throw new ModelError('plugin_unavailable', error instanceof Error ? String(services.plugins.brokers.redact(error.message)) : 'The integration action could not complete.'); }
  if (result.outcome === 'succeeded') return { status: 200, body: result.value };
  const value = plainObject(result.value) ? result.value : {};
  return { status: 400, body: { error: typeof value.code === 'string' ? value.code : 'plugin_unavailable', message: typeof value.error === 'string' ? value.error : 'The integration action could not complete.', ...(value.retryable === true ? { retryable: true } : {}), ...(typeof value.setupUrl === 'string' ? { setupUrl: value.setupUrl } : {}), ...(value.effectMayHaveOccurred === true ? { effectMayHaveOccurred: true } : {}) } };
}
