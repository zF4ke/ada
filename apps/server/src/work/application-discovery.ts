import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { ToolSchema } from '../models/request.ts';
import { WindowsProcess } from './process.ts';
import { applicationRequest } from './applications.ts';

export const findApplicationTool: ToolSchema = { type: 'function', function: { name: 'find_application',
  description: 'Find an owner-requested Windows app without launching it. Supply an app or executable name such as Paint, mspaint.exe or VLC. Checks executable PATH entries, registered App Paths and matching current-user app package manifests, then verifies launchable files. Returns at most 20 exact executable paths and lookup coverage. No recursive disk search, installation, local inference or focus changes. A missing match is partial inventory, not proof the app is absent. Choose the matching app before launch_application.',
  parameters: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string', minLength: 2, maxLength: 80, pattern: '^[A-Za-z0-9][A-Za-z0-9 ._-]*$' } } },
} };
export const applicationLookupPolicy = { timeoutMs: 5000, maximumResults: 20 } as const;
// Query text is JSON on stdin. PowerShell source and argument structure are fixed.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$query = [string](([Console]::In.ReadToEnd() | ConvertFrom-Json).query)
$needle = $query -replace '\.exe$',''
$results = [Collections.Generic.List[object]]::new()
$warnings = [Collections.Generic.List[string]]::new()
function Add-Candidate([string]$path,[string]$name,[string]$source) {
  if ($results.Count -ge 100 -or [string]::IsNullOrWhiteSpace($path)) { return }
  $results.Add(@{executable=[Environment]::ExpandEnvironmentVariables($path.Trim('"'));name=$name;source=$source})
}
try { Get-Command -Name ($needle+'.exe') -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 20 | ForEach-Object { Add-Candidate $_.Source $_.Name 'path' } } catch { $warnings.Add('PATH lookup unavailable') }
foreach ($root in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths','HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths')) {
  if (Test-Path -LiteralPath $root) {
    Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue | Select-Object -First 512 | Where-Object { $_.PSChildName.IndexOf($needle,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object {
      Add-Candidate $_.GetValue('') $_.PSChildName 'app-paths'
    }
  }
}
try {
  Get-AppxPackage -ErrorAction Stop | Where-Object { $_.Name.IndexOf($needle,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 20 | ForEach-Object {
    $package = $_
    try {
      $manifest = Get-AppxPackageManifest -Package $package.PackageFullName -ErrorAction Stop
      foreach ($app in $manifest.Package.Applications.Application) {
        if ($app.Executable -and $app.Executable.EndsWith('.exe',[StringComparison]::OrdinalIgnoreCase)) {
          $root = [IO.Path]::GetFullPath($package.InstallLocation).TrimEnd('\')+'\'
          $path = [IO.Path]::GetFullPath((Join-Path $package.InstallLocation ([string]$app.Executable)))
          if ($path.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) { Add-Candidate $path $package.Name 'appx-manifest' }
        }
      }
    } catch { $warnings.Add('An app package manifest could not be inspected') }
  }
} catch { $warnings.Add('Current-user app package lookup unavailable') }
@{candidates=@($results.ToArray());warnings=@($warnings.ToArray());coverage=@('path','app-paths','current-user-appx')} | ConvertTo-Json -Depth 4 -Compress
`;

export async function findApplication(query: unknown, signal: AbortSignal, authorize: () => Promise<boolean>, processes = new WindowsProcess(undefined, 128_000), attemptId: string = randomUUID()) {
  if (typeof query !== 'string' || query.length < 2 || query.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(query)) throw new Error('Supply a short app or executable name.');
  signal.throwIfAborted(); if (!await authorize()) throw new Error('Application lookup stopped.'); signal.throwIfAborted();
  const deadline = AbortSignal.timeout(applicationLookupPolicy.timeoutMs), bounded = AbortSignal.any([signal, deadline]);
  const started = Date.now(), executable = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const result = await processes.run({ attempt: attemptId, executable, arguments: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    cwd: process.env.SystemRoot ?? 'C:/Windows', input: Buffer.from(JSON.stringify({ query })) }, bounded, authorize);
  if (!result.released) return { outcome: 'uncertain' as const, released: false, value: { error: 'Application lookup cleanup is unconfirmed.' } };
  if (bounded.aborted || result.outcome !== 'exited' || result.exitCode !== 0 || result.truncated) return { outcome: signal.aborted ? 'cancelled' as const : 'failed' as const, released: true,
    value: { error: 'The bounded application lookup was unavailable. Use a focused path check instead.', elapsedMs: Date.now() - started } };
  const raw = JSON.parse(result.stdout) as { candidates?: { executable?: unknown; name?: unknown; source?: unknown }[]; warnings?: unknown; coverage?: unknown };
  if (!Array.isArray(raw.candidates) || raw.candidates.length > 100) throw new Error('Invalid application lookup response.');
  const found = new Map<string, { executable: string; name: string; source: string }>();
  for (const candidate of raw.candidates) {
    if (bounded.aborted) break;
    try {
      const launch = applicationRequest({ executable: candidate.executable, arguments: [] });
      if (!(await stat(launch.executable)).isFile()) continue;
      found.set(launch.executable.toLowerCase(), { executable: launch.executable, name: String(candidate.name ?? '').slice(0, 160), source: String(candidate.source ?? '').slice(0, 40) });
    } catch { /* Missing aliases and non-launchable entries are not executable matches. */ }
  }
  signal.throwIfAborted();
  return { outcome: 'succeeded' as const, released: true, value: { query, applications: [...found.values()].slice(0, applicationLookupPolicy.maximumResults),
    truncated: found.size > applicationLookupPolicy.maximumResults, coverage: raw.coverage, warnings: raw.warnings, elapsedMs: Date.now() - started, launched: false } };
}
