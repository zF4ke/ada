import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { protect } from './dpapi.ts';

export type Protection = typeof protect;
function parse(bytes: string) {
  try { return JSON.parse(bytes) as unknown; }
  catch { throw new Error('The protected configuration is invalid.'); }
}

/** Commit protected bytes before removing a validated legacy configuration. */
export async function saveProtectedJson(path: string, value: unknown, protection: Protection = protect) {
  const bytes = Buffer.from(JSON.stringify(value));
  const encrypted = await protection('protect', bytes);
  if (!(await protection('unprotect', encrypted)).equals(bytes)) throw new Error('Credential protection verification failed.');
  await mkdir(dirname(path), { recursive: true });
  const destination = `${path}.dpapi`, temporary = `${destination}.${randomUUID()}.staging`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(encrypted); await file.sync(); } finally { await file.close(); }
    await rename(temporary, destination);
    await rm(path, { force: true });
  } finally { await rm(temporary, { force: true }); }
}

export async function loadProtectedJson<T>(path: string, validate: (value: unknown) => T, protection: Protection = protect): Promise<T> {
  let encrypted: Buffer;
  try { encrypted = await readFile(`${path}.dpapi`); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const value = validate(parse(await readFile(path, 'utf8')));
    await saveProtectedJson(path, value, protection);
    return value;
  }
  // A damaged protected file must never fall back to stale plaintext credentials.
  const value = validate(parse((await protection('unprotect', encrypted)).toString('utf8')));
  await rm(path, { force: true });
  return value;
}
