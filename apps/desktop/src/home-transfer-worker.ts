import { spawn } from 'node:child_process';

/** Passwords travel over the private pipe, never through process arguments or retained task input. */
export function runHomeTransferWorker(node: string, arguments_: string[], password?: string): Promise<string> {
  if (password !== undefined && (typeof password !== 'string' || Buffer.byteLength(password) > 1024)) throw new Error('The master password is too long.');
  return new Promise((accept, reject) => {
    const child = spawn(node, arguments_, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', failure = '', invalid = false;
    child.stdout.on('data', bytes => { output += bytes.toString(); if (Buffer.byteLength(output) > 64 * 1024) { invalid = true; child.kill(); } });
    child.stderr.on('data', bytes => { failure += bytes.toString(); if (Buffer.byteLength(failure) > 4096) { invalid = true; child.kill(); } });
    child.once('error', () => reject(new Error('The home transfer worker could not start.')));
    child.once('close', code => code === 0 && !invalid ? accept(output) : reject(new Error(invalid ? 'The home transfer worker returned an invalid response.' : failure.trim() || 'The home transfer failed. Existing data was retained; inspect the transfer receipt before retrying.')));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(password ? { password } : {}));
  });
}
