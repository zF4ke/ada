import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const run = promisify(execFile);
if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) throw new Error('This setup command requires Windows.');
const npm = process.env.npm_execpath;
if (!npm || !existsSync(npm)) throw new Error('Run npm run setup:opencode from the Ada checkout.');
const directory = join(process.env.LOCALAPPDATA, 'Ada', 'tools', 'opencode-1.18.33');
await run(process.execPath, [npm, 'install', '--prefix', directory, '--no-audit', '--no-fund', '--save-exact', 'opencode-ai@1.18.33'], { windowsHide: true });
const binary = join(directory, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
const { stdout } = await run(binary, ['--version'], { windowsHide: true, timeout: 15000 });
if (stdout.trim() !== '1.18.33') throw new Error('The installed OpenCode binary did not report the qualified version.');
console.log(`Ada will use OpenCode 1.18.33 at ${binary}`);
console.log('Authenticate Zen in Ada model settings, then run the live boundary checks.');
