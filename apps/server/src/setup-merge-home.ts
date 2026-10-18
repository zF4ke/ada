import { copyFile, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openDatabase } from './security/database.ts';
import { protectDataDirectory } from './security/data-directory.ts';
import { createDataKey } from '../../../packages/security/src/data-key.ts';
import { Persistence } from './persistence.ts';
import { validateConfiguration } from './models/configuration.ts';
import type { ModelConfiguration } from '../../../packages/protocol/src/models.ts';

/** Copy model preferences only. Opening the owner's database must never migrate it. */
export async function prepareSetupMergeHome(owner: string, directory: string) {
  await protectDataDirectory(directory);
  const marker = join(directory, 'setup-merge-home.json');
  try { if (JSON.parse(await readFile(marker, 'utf8')).version === 1) return; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const key = await createDataKey(directory); key.fill(0);
  await writeFile(join(directory, 'data-protection.json'), JSON.stringify({ version: 1, phase: 'encrypted', updatedAt: new Date().toISOString() }));
  let configuration: ModelConfiguration | undefined;
  if (await stat(join(owner, 'ada.sqlite')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) {
    const database = openDatabase(join(owner, 'ada.sqlite'), { readonly: true, fileMustExist: true });
    try {
      if (database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_configuration'").get()) {
        const row = database.prepare('SELECT value FROM model_configuration WHERE singleton=1').get() as { value: string } | undefined;
        if (row) configuration = validateConfiguration(JSON.parse(row.value));
      }
    } finally { database.close(); }
  }
  for (const name of ['openrouter.key.dpapi', 'zen.key.dpapi']) {
    try { await copyFile(join(owner, name), join(directory, name)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  try { await persistence.ready; if (configuration) await persistence.saveModelConfiguration(configuration); }
  finally { await persistence.close(); }
  await writeFile(marker, JSON.stringify({ version: 1 }));
}
