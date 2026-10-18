import { copyFile, lstat, readdir, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { verifiedSource } from '../../../server/src/self-change/source-inspection.ts';
import { readStoredFile } from '../../../../packages/security/src/files.ts';
import type { Connection, InputCommand } from '../../../../packages/protocol/src/index.ts';
import { requirePreservedSource, type SourceUpdateReview } from './source-preservation.ts';
import mergeInstructions from '../../../../resources/prompts/update-merge.md';
import type { ReportMergeProgress, MergePreparationProgress } from './merge-progress.ts';

async function copySource(source: string, target: string, report: (completed: number, total: number) => void) {
  const files: { path: string; bytes: number }[] = [];
  const visit = async (path: string) => {
    const info = await lstat(join(source, path));
    if (info.isSymbolicLink()) throw new Error('The incoming source cannot contain links.');
    if (info.isDirectory()) {
      await mkdir(join(target, path), { recursive: true });
      for (const name of await readdir(join(source, path))) await visit(join(path, name));
    } else if (info.isFile()) files.push({ path, bytes: info.size });
    else throw new Error('Invalid incoming source file.');
  };
  await visit('');
  const total = files.reduce((sum, file) => sum + file.bytes, 0); let completed = 0;
  report(0, total);
  for (const file of files) { await copyFile(join(source, file.path), join(target, file.path)); completed += file.bytes; report(completed, total); }
}

/** Retain the incoming source before the temporary installer disappears. Never edit a live checkout. */
export async function prepareMerge(source: string, data: string, reviewed: SourceUpdateReview, report: ReportMergeProgress = () => {}) {
  report({ stage: 'review', label: 'Checking your adopted source' });
  await requirePreservedSource(source, data, { mode: 'replace', reviewed });
  if (!reviewed.buildCommit) throw new Error('This installer has no source commit to merge.');
  const bundle = join(source, 'resources', 'development', 'source');
  const text = await readFile(join(bundle, 'source.json'), 'utf8');
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error('The incoming source manifest is too large.');
  const bytes = (stage: MergePreparationProgress['stage'], label: string) => (completed: number, total: number) => report({ stage, label, completed, total, percent: total ? Math.floor(completed / total * 100) : 100 });
  report({ stage: 'verify-source', label: 'Verifying incoming source' });
  await verifiedSource(join(bundle, 'checkout'), text, reviewed.buildCommit, new AbortController().signal, bytes('verify-source', 'Verifying incoming source'));
  const root = join(data, 'development', 'incoming');
  await mkdir(root, { recursive: true });
  const identity = createHash('sha256').update(JSON.stringify(reviewed)).update(text).digest('hex');
  const destination = join(root, identity), temporary = join(root, `staging-${randomUUID()}`);
  const makeCommand = (commandId: string): InputCommand => ({ version: 1, commandId, conversationId: 'main', content:
    `${mergeInstructions}\n\nSource facts:\n${JSON.stringify({ incomingSource: join(destination, 'checkout'), incomingCommit: reviewed.buildCommit, previousHome: data, adopted: reviewed.releases })}` });
  const retained = async () => {
    const existing = await readFile(join(destination, 'source.json'), 'utf8');
    if (existing !== text) throw new Error('The retained incoming source changed.');
    await verifiedSource(join(destination, 'checkout'), existing, reviewed.buildCommit!, new AbortController().signal, bytes('verify-copy', 'Verifying retained source'));
    const saved = JSON.parse(await readFile(join(destination, 'request.json'), 'utf8')) as { reviewed: SourceUpdateReview; command: InputCommand };
    if (JSON.stringify(saved.reviewed) !== JSON.stringify(reviewed)) throw new Error('The retained merge review changed.');
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(saved.command?.commandId) || JSON.stringify(saved.command) !== JSON.stringify(makeCommand(saved.command.commandId))) throw new Error('The retained merge request changed.');
    return { path: destination, command: saved.command };
  };
  const exists = await lstat(destination).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
  if (exists) return retained();
  try {
    report({ stage: 'copy-source', label: 'Retaining incoming source' });
    await copySource(bundle, temporary, bytes('copy-source', 'Retaining incoming source'));
    if (await readFile(join(temporary, 'source.json'), 'utf8') !== text) throw new Error('The incoming source manifest changed while copying.');
    await verifiedSource(join(temporary, 'checkout'), text, reviewed.buildCommit, new AbortController().signal, bytes('verify-copy', 'Verifying retained source'));
    const command = makeCommand(randomUUID());
    await writeFile(join(temporary, 'request.json'), JSON.stringify({ version: 1, reviewed, command }));
    try { await rename(temporary, destination); }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      return retained();
    }
    return { path: destination, command };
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
