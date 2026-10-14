import { spawn } from 'node:child_process';
import { open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { ModelError } from './json.ts';

// The key travels through stdin, never command-line arguments or error messages.
const script = `Add-Type -AssemblyName System.Security
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
$bytes = [Convert]::FromBase64String($inputData.value)
$entropy = [Text.Encoding]::UTF8.GetBytes('Ada/provider-credentials/v1')
if ($inputData.operation -eq 'protect') {
  $result = [Security.Cryptography.ProtectedData]::Protect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
} else {
  $result = [Security.Cryptography.ProtectedData]::Unprotect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
}
[Console]::Out.Write([Convert]::ToBase64String($result))`;
export async function protect(operation: 'protect' | 'unprotect', value: Buffer): Promise<Buffer> {
  if (process.platform !== 'win32') throw new ModelError('credentials_unavailable', 'Encrypted credential storage requires Windows.');
  return new Promise((resolve, reject) => {
    const child = spawn(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let result = '';
    const timeout = setTimeout(() => child.kill(), 15_000);
    child.stdout.on('data', data => { result += data.toString(); if (result.length > 50_000) child.kill(); });
    child.on('error', () => { clearTimeout(timeout); reject(new ModelError('credentials_unavailable', 'Windows credential protection is unavailable.')); });
    child.on('close', code => {
      clearTimeout(timeout);
      if (code !== 0 || !result) reject(new ModelError('credentials_unavailable', 'Windows could not protect or open the API key.'));
      else resolve(Buffer.from(result, 'base64'));
    });
    child.stdin.on('error', () => { /* The close/error event reports failure without exposing input. */ });
    child.stdin.end(JSON.stringify({ operation, value: value.toString('base64') }));
  });
}

export class ModelCredentials {
  private key = '';
  private saving: Promise<void> = Promise.resolve();
  constructor(private readonly directory: string, private readonly environmentKey = process.env.OPENROUTER_API_KEY, private readonly connector: 'openrouter' | 'zen' | 'serper' = 'openrouter') {}
  async load() {
    let encrypted: Buffer;
    try { encrypted = await readFile(join(this.directory, `${this.connector}.key.dpapi`)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { this.key = this.environmentKey ?? ''; return; } throw error; }
    this.key = (await protect('unprotect', encrypted)).toString('utf8');
  }
  configured() { return Boolean(this.key); }
  get() { if (!this.key) throw new ModelError('not_configured', `Connect ${this.connector === 'serper' ? 'Serper in web search settings' : this.connector === 'zen' ? 'Zen in model settings' : 'OpenRouter in model settings'}.`); return this.key; }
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
