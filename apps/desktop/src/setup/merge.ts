import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { verifiedSource } from '../../../server/src/self-change/source-inspection.ts';
import { readStoredFile } from '../../../../packages/security/src/files.ts';
import type { Connection, InputCommand } from '../../../../packages/protocol/src/index.ts';
import { requirePreservedSource, type SourceUpdateReview } from './source-preservation.ts';
import mergeInstructions from '../../../../resources/prompts/update-merge.md';

/** Retain the incoming source before the temporary installer disappears. Never edit a live checkout. */
export async function prepareMerge(source: string, data: string, reviewed: SourceUpdateReview) {
  await requirePreservedSource(source, data, { mode: 'replace', reviewed });
  if (!reviewed.buildCommit) throw new Error('This installer has no source commit to merge.');
  const bundle = join(source, 'resources', 'development', 'source');
  const text = await readFile(join(bundle, 'source.json'), 'utf8');
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error('The incoming source manifest is too large.');
  await verifiedSource(join(bundle, 'checkout'), text, reviewed.buildCommit, new AbortController().signal);
  const root = join(data, 'development', 'incoming');
  await mkdir(root, { recursive: true });
  const identity = createHash('sha256').update(JSON.stringify(reviewed)).update(text).digest('hex');
  const destination = join(root, identity), temporary = join(root, `staging-${randomUUID()}`);
  try {
    await cp(bundle, temporary, { recursive: true, errorOnExist: true, force: false });
    if (await readFile(join(temporary, 'source.json'), 'utf8') !== text) throw new Error('The incoming source manifest changed while copying.');
    await verifiedSource(join(temporary, 'checkout'), text, reviewed.buildCommit, new AbortController().signal);
    const makeCommand = (commandId: string): InputCommand => ({ version: 1, commandId, conversationId: 'main', content:
      `${mergeInstructions}\n\nSource facts:\n${JSON.stringify({ incomingSource: join(destination, 'checkout'), incomingCommit: reviewed.buildCommit, previousHome: data, adopted: reviewed.releases })}` });
    const command = makeCommand(randomUUID());
    await writeFile(join(temporary, 'request.json'), JSON.stringify({ version: 1, reviewed, command }));
    try { await rename(temporary, destination); }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      const existing = await readFile(join(destination, 'source.json'), 'utf8');
      if (existing !== text) throw new Error('The retained incoming source changed.');
      await verifiedSource(join(destination, 'checkout'), existing, reviewed.buildCommit, new AbortController().signal);
    }
    const saved = JSON.parse(await readFile(join(destination, 'request.json'), 'utf8')) as { reviewed: SourceUpdateReview; command: InputCommand };
    if (JSON.stringify(saved.reviewed) !== JSON.stringify(reviewed)) throw new Error('The retained merge review changed.');
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(saved.command?.commandId) || JSON.stringify(saved.command) !== JSON.stringify(makeCommand(saved.command.commandId))) throw new Error('The retained merge request changed.');
    return { path: destination, command: saved.command };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

export async function sendMergeRequest(data: string, command: InputCommand, request: typeof fetch = fetch) {
  let connection: Connection;
  try { connection = JSON.parse((await readStoredFile(join(data, 'connection.json'))).toString('utf8')) as Connection; }
  catch { throw new Error('Start Ada Server on this PC, then try Merge with Ada again. The incoming source was retained.'); }
  if (connection.version !== 1 || !Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65535 || !/^[a-f0-9]{64}$/.test(connection.token) || connection.host) throw new Error('The local Ada Server connection is invalid.');
  try {
    const health = await request(`http://127.0.0.1:${connection.port}/v1/health`, { headers: { Authorization: `Bearer ${connection.token}` }, signal: AbortSignal.timeout(10000) });
    if (!health.ok || (await health.json() as { instanceId?: string }).instanceId !== connection.instanceId) throw new Error('A different local server answered.');
    const response = await request(`http://127.0.0.1:${connection.port}/v1/input`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Merge request was not accepted.');
    const receipt = await response.json() as { commandId?: string };
    if (receipt.commandId !== command.commandId) throw new Error('Merge request receipt did not match.');
    return { commandId: command.commandId };
  } catch { throw new Error('Ada Server did not confirm the merge request. Check its status and retry. Retrying uses the same request identity.'); }
}
