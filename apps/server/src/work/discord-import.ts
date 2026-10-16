import { JSONParser, TokenType } from '@streamparser/json';
import type { StoredReader } from '../../../../packages/security/src/files.ts';
import { lstat } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import type { Persistence } from '../persistence.ts';
import type { WorkspaceFiles } from './files.ts';
import { retainWorkspaceAsset } from './assets.ts';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a Discord export object.');
  return value as ObjectValue;
};
const known = ['guild', 'channel', 'dateRange', 'exportedAt', 'messageCount'];
type RetainedAttachment = { recordId: string; revisionId: string; hash: string; bytes: number; mediaType: string };
type Summary = { messages: number; attachments: number; retained: number; missing: number; remote: number; namespace: string };
function line(id: string, value: unknown, author?: string, occurredAt?: string) {
  const text = JSON.stringify(value);
  if (text.length > 4_000_000) throw new Error('A Discord record exceeds the source size limit.');
  return Buffer.from(JSON.stringify({ id, text, ...(author ? { author } : {}), ...(occurredAt ? { occurredAt } : {}) }) + '\n');
}

async function* normalize(input: StoredReader, files: WorkspaceFiles, sourcePath: string, original: unknown, signal: AbortSignal,
  retain: (path: string) => Promise<RetainedAttachment>, finish: (summary: Summary) => void) {
  const parser = new JSONParser({ paths: ['$.messages.*', ...known.map(key => `$.${key}`)], keepStack: false });
  const metadata: ObjectValue = {}, keys = new Set<string>(), ids = new Set<string>();
  const pending: ObjectValue[] = [];
  const decoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true });
  let depth = 0, keyExpected = false, valueExpected = false, rootKey = '', hasMessages = false, total = 0, lastValue = 0;
  let messages = 0, attachments = 0, retained = 0, missing = 0, remote = 0;
  const retainedFiles = new Map<string, RetainedAttachment>();
  parser.onToken = ({ token, value }) => {
    if (depth === 0 && !keys.size && token !== TokenType.LEFT_BRACE && total <= 32768) throw new Error('Expected one Discord export object.');
    if (depth === 1 && keyExpected && token === TokenType.STRING) {
      rootKey = String(value); keyExpected = false;
      if (keys.has(rootKey) || keys.size >= 1000) throw new Error('Duplicate or excessive export metadata fields.');
      keys.add(rootKey);
    } else if (depth === 1 && token === TokenType.COLON) valueExpected = true;
    else if (depth === 1 && valueExpected) {
      valueExpected = false;
      if (rootKey === 'messages') { if (token !== TokenType.LEFT_BRACKET) throw new Error('Discord messages must be an array.'); hasMessages = true; }
    }
    if (token === TokenType.LEFT_BRACE || token === TokenType.LEFT_BRACKET) { depth++; if (depth > 128) throw new Error('The export nesting is too deep.'); if (depth === 1) keyExpected = true; }
    if (token === TokenType.RIGHT_BRACE || token === TokenType.RIGHT_BRACKET) depth--;
    if (depth === 1 && token === TokenType.COMMA) keyExpected = true;
    if (token === TokenType.NUMBER && typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) throw new Error('The export contains a number that cannot be retained exactly.');
  };
  parser.onValue = ({ key, value, stack }) => {
    lastValue = total;
    if (stack.length === 2 && stack[1]?.key === 'messages' && typeof key === 'number') pending.push(object(value));
    else if (stack.length === 1 && typeof key === 'string') metadata[key] = value;
  };
  const buffer = Buffer.alloc(32768);
  while (true) {
    signal.throwIfAborted();
    const { bytesRead } = await input.read(buffer, 0, buffer.length, total);
    if (!bytesRead) break;
    total += bytesRead;
    if (total - lastValue > 24_000_000) throw new Error('A Discord record exceeds the parser size limit.');
    decoder.decode(buffer.subarray(0, bytesRead), { stream: true });
    parser.write(buffer.subarray(0, bytesRead));
    while (pending.length) {
      const message = pending.shift()!;
      if (typeof message.id !== 'string' || !/^\d+$/.test(message.id) || ids.has(message.id) || typeof message.content !== 'string' ||
        typeof message.timestamp !== 'string' || !Number.isFinite(Date.parse(message.timestamp))) throw new Error('Invalid or duplicate Discord message identity, content or timestamp.');
      ids.add(message.id); messages++;
      const author = object(message.author);
      yield line(message.id, { format: 'discord-export-message-v1', message }, typeof author.name === 'string' ? author.name : undefined, message.timestamp);
      const forwarded = message.forwardedMessage ? object(message.forwardedMessage) : undefined;
      for (const [isForwarded, owner] of [[false, message], [true, forwarded]] as const) {
        if (!owner) continue;
        const values = owner.attachments ?? [];
        if (!Array.isArray(values)) throw new Error('Invalid Discord attachment list.');
        for (const [index, raw] of values.entries()) {
          const attachment = object(raw);
          if (typeof attachment.url !== 'string' || typeof attachment.fileName !== 'string') throw new Error('Invalid Discord attachment reference.');
          let availability = 'missing', path: string | undefined;
          if (/^https?:\/\//i.test(attachment.url)) { availability = 'remote'; remote++; }
          else {
            try {
              path = relative(files.root, resolve(dirname(sourcePath), attachment.url));
              const stat = await lstat(await files.path(path));
              if (stat.isFile()) availability = 'local';
            } catch { path = undefined; }
            if (availability !== 'local') missing++;
          }
          attachments++;
          let asset: RetainedAttachment | undefined;
          if (availability === 'local' && path) {
            asset = retainedFiles.get(path.toLowerCase());
            if (!asset) { asset = await retain(path); retainedFiles.set(path.toLowerCase(), asset); }
            retained++;
          }
          yield line(`attachment/${message.id}/${isForwarded ? 'forwarded' : 'own'}/${index}`, {
            format: 'discord-attachment-reference-v1', messageId: message.id, forwarded: isForwarded, attachment, availability,
            ...(availability === 'local' ? { workspacePath: path } : {}), retainedBytes: !!asset,
            ...(asset ? { asset, extraction: 'pending' } : { extraction: 'unavailable' }),
          });
        }
      }
    }
  }
  decoder.decode();
  if (!parser.isEnded) parser.end();
  if (!hasMessages || metadata.messageCount !== messages) throw new Error('Discord export is incomplete or its message count does not match.');
  const channel = object(metadata.channel);
  if (typeof channel.id !== 'string' || !/^\d+$/.test(channel.id)) throw new Error('The export has no valid channel identity.');
  const summary = { messages, attachments, retained, missing, remote, namespace: `discord/channel/${channel.id}` };
  yield line('export-metadata', { format: 'discord-export-metadata-v1', original, ...metadata, ...summary,
    unknownRootFields: [...keys].filter(key => key !== 'messages' && !known.includes(key)),
    uncertainty: 'Exporter-produced content may contain formatted mentions or synthesized system messages. Forwarded authorship is not established by the outer author. Only attachments with retainedBytes=true have retained bytes; retention does not imply extraction or interpretation. Unknown root fields remain in the original export.' });
  finish(summary);
}

export async function prepareDiscordImport(persistence: Persistence, directory: string, files: WorkspaceFiles, taskId: string,
  args: { path: string; output: string }, signal: AbortSignal, authorize: () => Promise<boolean>) {
  if ((await files.path(args.path)).toLowerCase() === (await files.path(args.output)).toLowerCase()) throw new Error('Use a new output path.');
  const retained = await retainWorkspaceAsset(persistence, directory, files, taskId, { path: args.path, purpose: 'Original Discord export.' }, signal, authorize);
  if (retained.outcome !== 'succeeded') return retained;
  const original = retained.value as { hash: string; bytes: number; recordId: string; revisionId: string };
  const input = await new KnowledgeAssets(directory, persistence).openVerified(original.hash, original.bytes, signal);
  let summary: Summary | undefined;
  try {
    const retain = async (path: string) => {
      const result = await retainWorkspaceAsset(persistence, directory, files, taskId,
        { path, purpose: 'Original Discord attachment.' }, signal, authorize);
      if (result.outcome !== 'succeeded') throw new Error('Attachment retention stopped. Previously retained originals remain available; retry preparation to resume.');
      const { recordId, revisionId, hash, bytes, mediaType } = result.value as RetainedAttachment;
      return { recordId, revisionId, hash, bytes, mediaType };
    };
    const output = await files.createStream(args.output, normalize(input, files, await files.path(args.path), original, signal, retain, value => { summary = value; }), signal);
    return { outcome: 'succeeded' as const, released: true, value: { output, original, ...summary,
      next: 'Import the generated JSONL with import_sources and the returned namespace. Local attachments have retained asset identities in their records and await extraction or image inspection. Missing and remote references require follow-up; they were not downloaded or read.' } };
  } finally { await input.close(); }
}
