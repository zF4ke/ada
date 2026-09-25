import { OwnedStdio } from '../../apps/server/src/work/owned-stdio.ts';
import { join } from 'node:path';

const descendant = "setInterval(()=>require('node:fs').appendFileSync('descendant-writes','x'),20)";
const script = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore',detached:true}).unref(); process.stdin.resume(); setInterval(()=>{},1000);`;
const owned = new OwnedStdio({ executable: process.execPath, arguments: ['-e', script], cwd: process.argv[2]! }, join(__dirname, 'AdaJob.exe'));
owned.stdin.on('error', () => {});
owned.on('error', () => { process.exitCode = 1; });
