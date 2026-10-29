import { protect as windowsProtect } from '../../../../packages/security/src/dpapi.ts';
import { open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { ModelError } from './json.ts';

export async function protect(operation: 'protect' | 'unprotect', value: Buffer): Promise<Buffer> {
  try { return await windowsProtect(operation, value); }
  catch { throw new ModelError('credentials_unavailable', 'Windows could not protect or open the credential.'); }
}

export class ModelCredentials {
  private key = '';
  private saving: Promise<void> = Promise.resolve();
  constructor(private readonly directory: string, private readonly environmentKey = process.env.OPENROUTER_API_KEY, private readonly connector: 'openrouter' | 'zen' | 'serper' | 'artificialanalysis' = 'openrouter') {}
  async load() {
    let encrypted: Buffer;
    try { encrypted = await readFile(join(this.directory, `${this.connector}.key.dpapi`)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { this.key = this.environmentKey ?? ''; return; } throw error; }
    this.key = (await protect('unprotect', encrypted)).toString('utf8');
  }
  configured() { return Boolean(this.key); }
  get() { if (!this.key) throw new ModelError('not_configured', `Connect ${this.connector === 'artificialanalysis' ? 'Artificial Analysis in model settings' : this.connector === 'serper' ? 'Serper in web search settings' : this.connector === 'zen' ? 'Zen in model settings' : 'OpenRouter in model settings'}.`); return this.key; }
  async set(value: unknown) {
    if (typeof value !== 'string' || value.length < 8 || value.length > 4096 || /\s/.test(value)) throw new ModelError('invalid_key', 'Enter a valid API key.');
    const saved = this.saving.then(() => this.write(value));
    this.saving = saved.catch(() => undefined);
    return saved;
  }
  private async write(value: string) {
    const encrypted = await protect('protect', Buffer.from(value));
    const path = join(this.directory, `${this.connector}.key.dpapi`);
    const file = await open(`${path}.next`, 'w', 0o600);
    try { await file.writeFile(encrypted); await file.sync(); } finally { await file.close(); }
    await rename(`${path}.next`, path);
    this.key = value;
  }
}
