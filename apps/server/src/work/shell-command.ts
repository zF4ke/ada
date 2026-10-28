import { join } from 'node:path';

/** Keep shell encoding and noninteractive progress consistent across task calls. */
export function powershellCommand(script: string) {
  const initialization = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$OutputEncoding = [Console]::OutputEncoding',
    // Windows PowerShell otherwise decodes BOMless files as ANSI. Explicit -Encoding still wins.
    "$PSDefaultParameterValues['Get-Content:Encoding'] = 'utf8'",
  ];
  return {
    executable: join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    arguments: ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from([...initialization, script].join('\n'), 'utf16le').toString('base64')],
  };
}
