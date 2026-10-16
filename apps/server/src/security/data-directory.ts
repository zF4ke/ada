import { spawn } from 'node:child_process';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const script = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$path = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Data directory cannot be a link.' }
$acl = [IO.Directory]::GetAccessControl($path)
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$expected = @($user.Value, 'S-1-5-18', 'S-1-5-32-544')
$rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
$valid = $acl.AreAccessRulesProtected -and $rules.Count -eq 3
foreach ($rule in $rules) {
  if ($rule.IdentityReference.Value -notin $expected -or $rule.IsInherited -or $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or $rule.InheritanceFlags -ne [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit' -or $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) { $valid = $false }
}
if ($valid -and @($rules | ForEach-Object { $_.IdentityReference.Value } | Select-Object -Unique).Count -eq 3) { exit 0 }
$acl.SetAccessRuleProtection($true, $false)
foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleSpecific($rule) }
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
$propagate = [Security.AccessControl.PropagationFlags]::None
$allow = [Security.AccessControl.AccessControlType]::Allow
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
foreach ($sid in @($user, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'), [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, [Security.AccessControl.FileSystemRights]::FullControl, $inherit, $propagate, $allow))
}
[IO.Directory]::SetAccessControl($path, $acl)
`;

/** Keep Ada's data separate from permissions inherited from development tools. */
export async function protectDataDirectory(directory: string) {
  const path = resolve(directory);
  const forbidden = [dirname(path), homedir(), process.env.LOCALAPPDATA, process.env.APPDATA, process.env.SystemRoot].filter(Boolean).map(value => resolve(value!).toLowerCase());
  const homeRelative = relative(path, homedir());
  if (dirname(path) === path || forbidden.includes(path.toLowerCase()) || homeRelative && !isAbsolute(homeRelative) && homeRelative !== '..' && !homeRelative.startsWith(`..${sep}`)) throw new Error('Choose a dedicated folder for Ada data.');
  await mkdir(path, { recursive: true });
  if ((await lstat(path)).isSymbolicLink() || (await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Ada data cannot use a linked directory.');
  if (process.platform !== 'win32') throw new Error('Protected Ada data requires Windows.');
  await new Promise<void>((accept, reject) => {
    const child = spawn(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 300_000);
    child.once('error', () => { clearTimeout(timer); reject(new Error('Windows could not protect Ada data permissions.')); });
    child.once('close', code => { clearTimeout(timer); if (code === 0) accept(); else reject(new Error('Windows could not protect Ada data permissions.')); });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(path));
  });
}
