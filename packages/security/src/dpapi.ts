import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';

const script = `Add-Type -AssemblyName System.Security
$ErrorActionPreference = 'Stop'
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
$bytes = [Convert]::FromBase64String($inputData.value)
$entropy = [Text.Encoding]::UTF8.GetBytes('Ada/provider-credentials/v1')
if ($inputData.operation -eq 'protect') {
  $result = [Security.Cryptography.ProtectedData]::Protect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
} else {
  $result = [Security.Cryptography.ProtectedData]::Unprotect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
}
[Console]::Out.Write([Convert]::ToBase64String($result))`;
const powershell = () => join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const unavailable = () => new Error('Windows could not protect or open the credential.');
const input = (operation: 'protect' | 'unprotect', value: Buffer) => JSON.stringify({ operation, value: value.toString('base64') });

/** Credential bytes use stdin and stdout, never command-line arguments or diagnostic output. */
export async function protect(operation: 'protect' | 'unprotect', value: Buffer): Promise<Buffer> {
  if (process.platform !== 'win32') throw unavailable();
  return new Promise((resolve, reject) => {
    const child = spawn(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let result = '';
    const timer = setTimeout(() => child.kill(), 15_000);
    child.stdout.on('data', data => { result += data.toString(); if (result.length > 50_000) child.kill(); });
    child.once('error', () => { clearTimeout(timer); reject(unavailable()); });
    child.once('close', code => { clearTimeout(timer); if (code !== 0 || !result) reject(unavailable()); else resolve(Buffer.from(result, 'base64')); });
    child.stdin.on('error', () => {});
    child.stdin.end(input(operation, value));
  });
}

/** SQLite opens synchronously. A process caches the unwrapped key after its first open. */
export function protectSync(operation: 'protect' | 'unprotect', value: Buffer): Buffer {
  if (process.platform !== 'win32') throw unavailable();
  try {
    const result = execFileSync(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script], { input: input(operation, value), windowsHide: true, timeout: 15_000, maxBuffer: 50_000, stdio: ['pipe', 'pipe', 'ignore'] });
    if (!result.length) throw unavailable();
    return Buffer.from(result.toString(), 'base64');
  } catch { throw unavailable(); }
}
